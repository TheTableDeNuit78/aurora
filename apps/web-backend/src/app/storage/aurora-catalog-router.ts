import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { createGunzip } from 'node:zlib';
import { Router, type Request } from 'express';
import {
    AURORA_CATALOG_COUNT_HEADER,
    AURORA_CATALOG_PATH,
    AURORA_CATALOG_TYPES,
    HOSTED_MIRROR_HEADER,
    isAuroraCatalogType,
    type AuroraCatalogCounts,
    type AuroraCatalogType,
} from '@iptvnator/shared/interfaces';
import type { ServerStorage } from './server-storage';
import { StorageRequestError } from './storage-route-errors';

/**
 * 3R-TEL-CATALOGUE (d): the PC puts each catalog of its accounts here, gzip
 * as it will be served, and the phone reads it, conditionally on its version
 * — never the provider (notes/fenetre-5-outils/tel-catalogue/MESURE.md: 7.9 MB
 * instead of 76.5, and no list asked of the provider). Kept in memory and on
 * the server's disk: a restart of the server keeps them.
 */

/** One PUT carries this at most (the biggest gzip measured: 5.6 MB). */
export const AURORA_CATALOG_MAX_BYTES = 64 * 1024 * 1024;

const ROUTE = AURORA_CATALOG_PATH.replace(/^\/v1/, '');
const INSTANCE_HEADER = 'x-iptvnator-instance-id';
/**
 * The PC writes the version first, then the type, then (T-TEL-COMPTES-CATALOGUE)
 * the count of its rows: the server reads them there. A catalog put before the
 * count existed has none.
 */
const OPENING =
    /^\{"version":"([A-Za-z0-9._-]{1,128})","type":"(live|movie|series)",(?:"count":(\d{1,9}),)?/;
const OPENING_BYTES = 256;
const MAX_ACCOUNT_LENGTH = 256;
/** Windows refuses to replace a file another handle still reads: tried again. */
const RENAME_TRIES = 5;

interface CatalogOpening {
    readonly version: string;
    /** Its rows, as the PC counted them; `null`: put without the count. */
    readonly count: number | null;
}

interface KeptCatalog extends CatalogOpening {
    readonly body: Buffer;
}

export interface AuroraCatalogRouterOptions {
    readonly maxBytes?: number;
    /** By default beside the server's database (`IPTVNATOR_DATA_DIR`). */
    readonly directory?: string;
}

export function createAuroraCatalogRouter(
    storage: ServerStorage,
    options: AuroraCatalogRouterOptions = {}
): Router {
    const router = Router();
    const maxBytes = options.maxBytes ?? AURORA_CATALOG_MAX_BYTES;
    const directory =
        options.directory ??
        join(dirname(storage.database.path), 'aurora-catalog');
    /** type:account → the catalog; null: none, on the disk either. */
    const kept = new Map<string, KeptCatalog | null>();

    const keyOf = (account: string, type: AuroraCatalogType) =>
        `${type}:${account}`;
    // Any id stays a safe, case-proof file name.
    const fileOf = (account: string, type: AuroraCatalogType) =>
        join(
            directory,
            `${createHash('sha1').update(account).digest('hex')}-${type}.json.gz`
        );

    const load = async (
        account: string,
        type: AuroraCatalogType
    ): Promise<KeptCatalog | null> => {
        const key = keyOf(account, type);
        const known = kept.get(key);
        if (known !== undefined) return known;
        let found: KeptCatalog | null = null;
        try {
            const body = await readFile(fileOf(account, type));
            const opening = await catalogOpening(body, type);
            found = opening ? { ...opening, body } : null;
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        }
        // A PUT that landed while the disk was read wins.
        if (!kept.has(key)) kept.set(key, found);
        return kept.get(key) ?? null;
    };

    const keep = async (
        account: string,
        type: AuroraCatalogType,
        catalog: KeptCatalog
    ) => {
        await mkdir(directory, { recursive: true });
        const file = fileOf(account, type);
        const temporary = `${file}.${randomUUID()}.tmp`;
        try {
            await writeFile(temporary, catalog.body);
            await renameOver(temporary, file);
        } catch (error) {
            await rm(temporary, { force: true }).catch(() => undefined);
            throw error;
        }
        kept.set(keyOf(account, type), catalog);
    };

    // The account left the server: its catalogs go with it.
    const forget = async (account: string, type: AuroraCatalogType) => {
        const key = keyOf(account, type);
        if (kept.get(key) === null) return;
        kept.set(key, null);
        await rm(fileOf(account, type), { force: true });
    };

    router.use(ROUTE, (req, res, next) => {
        // The phone keeps its own copy (IndexedDB) and asks with
        // If-None-Match itself: the browser keeps no second copy of it.
        res.set('Cache-Control', 'no-store');
        // The phone may read without it; whoever sends it means this server.
        const instance = req.get(INSTANCE_HEADER);
        if (instance !== undefined && instance !== storage.database.instanceId)
            throw instanceChanged();
        next();
    });

    // T-TEL-COMPTES-CATALOGUE: the phone's « Catalogue » box, from the
    // openings alone — never a whole catalog inflated.
    router.get(`${ROUTE}/:account`, async (req, res) => {
        const account = requireAccount(
            (req.params as { account?: unknown }).account
        );
        if (!storage.playlists.exists(account)) {
            for (const type of AURORA_CATALOG_TYPES)
                await forget(account, type);
            throw nothingPut();
        }
        const counts: AuroraCatalogCounts = {
            live: null,
            movie: null,
            series: null,
        };
        await Promise.all(
            AURORA_CATALOG_TYPES.map(async (type) => {
                counts[type] = (await load(account, type))?.count ?? null;
            })
        );
        res.status(200).json(counts);
    });

    router.get(`${ROUTE}/:account/:type`, async (req, res) => {
        const { account, type } = requireTarget(req);
        if (!storage.playlists.exists(account)) {
            await forget(account, type);
            throw nothingPut();
        }
        const catalog = await load(account, type);
        if (!catalog) throw nothingPut();
        res.set('ETag', `"${catalog.version}"`);
        if (
            sameVersion(req.get('if-none-match'), catalog.version) &&
            sameCount(req.get(AURORA_CATALOG_COUNT_HEADER), catalog.count)
        ) {
            res.status(304).end();
            return;
        }
        res.set({
            'Content-Type': 'application/json',
            'Content-Encoding': 'gzip',
            'Content-Length': String(catalog.body.length),
        });
        // A HEAD gets the same headers, without the body (Node drops it).
        res.status(200).end(catalog.body);
    });

    router.put(`${ROUTE}/:account/:type`, async (req, res) => {
        if (!req.get(HOSTED_MIRROR_HEADER))
            throw new StorageRequestError(
                403,
                'pc_only',
                'Only the PC puts its catalog.'
            );
        if (req.get(INSTANCE_HEADER) !== storage.database.instanceId)
            throw instanceChanged();
        const { account, type } = requireTarget(req);
        if (!storage.playlists.exists(account))
            throw new StorageRequestError(
                404,
                'unknown_account',
                'No such account on this server.'
            );
        if (req.get('content-encoding')?.trim().toLowerCase() !== 'gzip')
            throw new StorageRequestError(
                415,
                'gzip_only',
                'A catalog is put gzip, as it is served.'
            );
        const body = await readBody(req, maxBytes);
        const opening = await catalogOpening(body, type);
        if (!opening)
            throw new StorageRequestError(
                400,
                'invalid_catalog',
                'Expected the gzip of { version, type, categories, items }, version first.'
            );
        await keep(account, type, { ...opening, body });
        res.set('ETag', `"${opening.version}"`).status(204).end();
    });

    return router;
}

const instanceChanged = () =>
    new StorageRequestError(
        409,
        'instance_changed',
        'Verify the server identity before reading or putting a catalog.'
    );

const nothingPut = () =>
    new StorageRequestError(404, 'no_catalog', 'No catalog put yet.');

function isAccountId(account: unknown): account is string {
    return (
        typeof account === 'string' &&
        !!account &&
        account === account.trim() &&
        account.length <= MAX_ACCOUNT_LENGTH
    );
}

function requireTarget(req: Request): {
    account: string;
    type: AuroraCatalogType;
} {
    const { account, type } = req.params as {
        account?: unknown;
        type?: unknown;
    };
    if (!isAccountId(account) || !isAuroraCatalogType(type))
        throw new StorageRequestError(
            400,
            'invalid_target',
            'Expected /:account/:type, the type live, movie or series.'
        );
    return { account, type };
}

function requireAccount(account: unknown): string {
    if (!isAccountId(account))
        throw new StorageRequestError(
            400,
            'invalid_target',
            'Expected /:account, the server id of an account.'
        );
    return account;
}

/** `If-None-Match`: the same version, strong or weak, or `*`. */
function sameVersion(header: string | undefined, version: string): boolean {
    if (!header) return false;
    return header.split(',').some((tag) => {
        const value = tag.trim();
        return value === '*' || value.replace(/^W\//, '') === `"${version}"`;
    });
}

/**
 * The PC's `HEAD` says the count of the catalog it would put: one kept with
 * another count (none, put before the count existed) is not « the same ».
 * Without the header (the phone), the version alone decides.
 */
function sameCount(header: string | undefined, count: number | null): boolean {
    return header === undefined || header.trim() === String(count);
}

/** The raw body (a gzip stays a gzip), refused past `maxBytes`. */
function readBody(req: Request, maxBytes: number): Promise<Buffer> {
    const tooLarge = () =>
        new StorageRequestError(
            413,
            'payload_too_large',
            `A catalog is ${maxBytes} bytes at most.`
        );
    const declared = Number(req.get('content-length'));
    if (declared > maxBytes) return Promise.reject(tooLarge());
    return new Promise((resolve, reject) => {
        const parts: Buffer[] = [];
        let size = 0;
        let settled = false;
        const fail = (error: Error) => {
            if (settled) return;
            settled = true;
            parts.length = 0;
            reject(error);
        };
        // Past the limit the rest still drains, so the 413 reaches the PC.
        req.on('data', (chunk: Buffer) => {
            if (settled) return;
            size += chunk.length;
            if (size > maxBytes) fail(tooLarge());
            else parts.push(chunk);
        });
        req.once('end', () => {
            if (settled) return;
            settled = true;
            resolve(Buffer.concat(parts, size));
        });
        req.on('error', fail);
        req.once('close', () => fail(new Error('Catalog upload aborted.')));
    });
}

/** The version (and count) the catalog opens on, if it is a gzip of this type's catalog. */
async function catalogOpening(
    body: Buffer,
    type: AuroraCatalogType
): Promise<CatalogOpening | null> {
    if (body.length < 2 || body[0] !== 0x1f || body[1] !== 0x8b) return null;
    const opening = await gunzipOpening(body, OPENING_BYTES);
    const match = opening && OPENING.exec(opening.toString('latin1'));
    if (!match || match[2] !== type) return null;
    return {
        version: match[1],
        count: match[3] === undefined ? null : Number(match[3]),
    };
}

/** The first `bytes` of a gzip, without inflating the rest; null: not gzip. */
function gunzipOpening(body: Buffer, bytes: number): Promise<Buffer | null> {
    return new Promise((resolve) => {
        const gunzip = createGunzip();
        const parts: Buffer[] = [];
        let size = 0;
        let settled = false;
        const settle = (value: Buffer | null) => {
            if (settled) return;
            settled = true;
            gunzip.destroy();
            resolve(value);
        };
        gunzip.on('data', (chunk: Buffer) => {
            parts.push(chunk);
            size += chunk.length;
            if (size >= bytes) settle(Buffer.concat(parts, size));
        });
        gunzip.once('end', () => settle(Buffer.concat(parts, size)));
        gunzip.on('error', () => settle(null));
        gunzip.end(body);
    });
}

async function renameOver(from: string, to: string): Promise<void> {
    for (let attempt = 1; ; attempt++) {
        try {
            await rename(from, to);
            return;
        } catch (error) {
            const code = (error as NodeJS.ErrnoException).code;
            if (
                attempt >= RENAME_TRIES ||
                (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES')
            )
                throw error;
            await new Promise((resolve) => setTimeout(resolve, 50 * attempt));
        }
    }
}
