import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGzip } from 'node:zlib';
import {
    AURORA_CATALOG_COUNT_HEADER,
    AURORA_CATALOG_PATH,
    HOSTED_MIRROR_HEADER,
    isAuroraCatalogType,
    normalizeXtreamContentTypes,
    type AuroraCatalogType,
} from '@iptvnator/shared/interfaces';
import { onCatalogChanged, onCatalogImported } from './catalog-imported-signal';
import { databaseWorkerClient } from './database-worker-client';
import { playlists, sharedXtreamAccounts } from './hosted-mirror-accounts';

/**
 * 3R-TEL-CATALOGUE (d): the PC puts on its own server each catalog its screens
 * read from its database — the categories and rows of one type of one
 * account — gzip, under a version that changes with the content. The phone
 * then reads 7.9 MB from the PC instead of 76.5 MB relayed from the provider
 * (notes/fenetre-5-outils/tel-catalogue/MESURE.md). Never the provider; one
 * pass at a time; an error is logged and the catalog tried again.
 */

/** C252 b: the catalog is refreshed every 6 h; read again past that. */
export const CATALOG_RECHECK_MS = 6 * 60 * 60 * 1000;
const CATALOG_GZIP_LEVEL = 6;
/** Rows serialized between two turns of the event loop. */
const SLICE_ROWS = 2_000;
const RETRY_BASE_MS = 60_000;
const RETRY_MAX_MS = 30 * 60_000;
const HEAD_TIMEOUT_MS = 10_000;
const PUT_TIMEOUT_MS = 120_000;
const INSTANCE_HEADER = 'x-iptvnator-instance-id';

export interface CatalogPushSession {
    readonly apiUrl: string;
    readonly code: string;
    readonly instanceId?: string | null;
}

export interface CatalogAccount {
    /** The PC's playlist id, in its database. */
    readonly pcId: string;
    /** The server's id of the same account: the phone's playlist id. */
    readonly remoteId: string;
    /** The types the account imports. */
    readonly types: readonly AuroraCatalogType[];
}

export interface CatalogDb {
    importStatus(pcId: string, type: AuroraCatalogType): Promise<unknown>;
    categories(pcId: string, type: AuroraCatalogType): Promise<unknown>;
    content(pcId: string, type: AuroraCatalogType): Promise<unknown>;
}

export interface CatalogPushDeps {
    readonly session: () => CatalogPushSession | null | undefined;
    readonly accounts: () => Promise<readonly CatalogAccount[]>;
    readonly db: CatalogDb;
    readonly log: (message: string) => void;
    readonly fetch?: typeof fetch;
    readonly now?: () => number;
    /** Delay of `schedule()`: the calls of one burst make one pass. */
    readonly waitMs?: number;
    /** Between two slices of rows. */
    readonly yieldToLoop?: () => Promise<void>;
}

export interface CatalogPush {
    /** A pass soon (after `waitMs`); the calls in between make one. */
    schedule(): void;
    /** A catalog may have changed: each one is read again at the next pass. */
    changed(): void;
    /**
     * 3R-TEL-CATEGORIES-GERER-F5: this account's catalog of a type changed
     * (its categories hidden or shown from the phone): read again and put
     * now, alone — the others stay as they are. Resolves when put (never
     * throws: an error is logged and tried again, as for any catalog).
     */
    refresh(pcId: string, type: AuroraCatalogType): Promise<void>;
    /** The server stops: no more pass, nothing remembered. */
    stop(): void;
    /** One pass now; asked during a pass, it runs once after it. */
    run(): Promise<void>;
    /** Resolves when no pass runs. */
    idle(): Promise<void>;
}

interface Known {
    readonly remoteId: string;
    /** The version the server holds, as far as the PC knows. */
    readonly version?: string;
    /** When the server last confirmed `version`. */
    readonly confirmedAt: number;
    /** When the base was last read for it. */
    readonly checkedAt: number;
    /** `changes` when the base was read; -1: read it at the next pass. */
    readonly mark: number;
    readonly failures: number;
    readonly retryAt: number;
}

interface LiveSession {
    readonly apiUrl: string;
    readonly code: string;
    readonly instanceId: string;
}

interface Built {
    readonly version: string;
    /** Its rows: the phone's « Catalogue » box (T-TEL-COMPTES-CATALOGUE). */
    readonly count: number;
    /** The JSON, in pieces, the version first: gzip as they come. */
    readonly parts: readonly string[];
}

export function createCatalogPush(deps: CatalogPushDeps): CatalogPush {
    const now = deps.now ?? Date.now;
    const waitMs = deps.waitMs ?? 2_000;
    const yieldToLoop =
        deps.yieldToLoop ??
        (() => new Promise<void>((resolve) => setImmediate(resolve)));
    /** `pcId \n type` → what the server holds. */
    const known = new Map<string, Known>();
    /**
     * Read again at the next pass whatever `known` says — kept apart, so a
     * pass already reading one cannot write its old mark over the ask.
     */
    const dirty = new Set<string>();
    let instance: string | undefined;
    let changes = 0;
    let generation = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let running: Promise<void> | undefined;
    let again = false;

    const send = async (
        url: string,
        session: LiveSession,
        method: 'HEAD' | 'PUT',
        headers: Record<string, string>,
        body?: RequestInit['body']
    ): Promise<number> => {
        const response = await (deps.fetch ?? fetch)(url, {
            method,
            headers: {
                Authorization: `Bearer ${session.code}`,
                [INSTANCE_HEADER]: session.instanceId,
                [HOSTED_MIRROR_HEADER]: '1',
                ...headers,
            },
            body,
            redirect: 'error',
            signal: AbortSignal.timeout(
                method === 'PUT' ? PUT_TIMEOUT_MS : HEAD_TIMEOUT_MS
            ),
        });
        // An answer's body is never read: its socket goes back free.
        await response.body?.cancel().catch(() => undefined);
        return response.status;
    };

    const build = async (
        pcId: string,
        type: AuroraCatalogType,
        gen: number
    ): Promise<Built | null> => {
        const categories = await deps.db.categories(pcId, type);
        const items = await deps.db.content(pcId, type);
        if (gen !== generation) return null;
        if (!Array.isArray(categories) || !Array.isArray(items))
            throw new Error('the database gave no rows');
        const head = JSON.stringify(categories);
        const hash = createHash('sha1').update(`${type}\n${head}\n`);
        const rows: string[] = [];
        for (let start = 0; start < items.length; start += SLICE_ROWS) {
            if (start > 0) {
                await yieldToLoop();
                if (gen !== generation) return null;
            }
            const slice = JSON.stringify(
                items.slice(start, start + SLICE_ROWS)
            ).slice(1, -1);
            const piece = start > 0 ? `,${slice}` : slice;
            hash.update(piece);
            rows.push(piece);
        }
        const version = hash.digest('hex');
        // The count follows the rows, so it changes only with the version.
        return {
            version,
            count: items.length,
            parts: [
                `{"version":"${version}","type":"${type}","count":${items.length},"categories":${head},"items":[`,
                ...rows,
                ']}',
            ],
        };
    };

    const one = async (
        session: LiveSession,
        account: CatalogAccount,
        type: AuroraCatalogType,
        key: string,
        gen: number
    ) => {
        const entry = known.get(key);
        const same = entry?.remoteId === account.remoteId ? entry : undefined;
        const forced = dirty.delete(key);
        const status = await deps.db.importStatus(account.pcId, type);
        if (gen !== generation) return;
        if (status !== 'completed') {
            // Read again once the import is done.
            if (same) known.set(key, { ...same, mark: -1 });
            return;
        }
        const at = now();
        if (!forced && same && at < same.retryAt) return;
        if (
            !forced &&
            same &&
            same.mark === changes &&
            at - same.checkedAt < CATALOG_RECHECK_MS
        )
            return;
        const mark = changes;
        const built = await build(account.pcId, type, gen);
        if (!built) return;
        const checkedAt = now();
        if (
            same?.version === built.version &&
            checkedAt - same.confirmedAt < CATALOG_RECHECK_MS
        ) {
            known.set(key, { ...same, checkedAt, mark });
            return;
        }
        const url = `${session.apiUrl}${AURORA_CATALOG_PATH}/${encodeURIComponent(account.remoteId)}/${type}`;
        // After a restart of the app the server may hold it already; one put
        // before the count existed is answered 200, and put again.
        const held = await send(url, session, 'HEAD', {
            'If-None-Match': `"${built.version}"`,
            [AURORA_CATALOG_COUNT_HEADER]: String(built.count),
        });
        if (gen !== generation) return;
        if (held !== 304) {
            if (held !== 200 && held !== 404)
                throw new Error(`the server answered ${held} to HEAD`);
            const gz = await gzipParts(built.parts);
            if (gen !== generation) return;
            const put = await send(
                url,
                session,
                'PUT',
                {
                    'Content-Type': 'application/json',
                    'Content-Encoding': 'gzip',
                },
                new Uint8Array(
                    gz.buffer as ArrayBuffer,
                    gz.byteOffset,
                    gz.byteLength
                )
            );
            if (gen !== generation) return;
            if (put !== 204)
                throw new Error(`the server answered ${put} to PUT`);
        }
        known.set(key, {
            remoteId: account.remoteId,
            version: built.version,
            confirmedAt: now(),
            checkedAt,
            mark,
            failures: 0,
            retryAt: 0,
        });
    };

    // The next pass tries again, then 1 min later, 2, 4… up to 30 min.
    const failed = (key: string, remoteId: string) => {
        const entry = known.get(key);
        const same = entry?.remoteId === remoteId ? entry : undefined;
        const failures = (same?.failures ?? 0) + 1;
        known.set(key, {
            remoteId,
            version: same?.version,
            confirmedAt: same?.confirmedAt ?? 0,
            checkedAt: same?.checkedAt ?? 0,
            mark: -1,
            failures,
            retryAt:
                now() +
                (failures < 2
                    ? 0
                    : Math.min(
                          RETRY_BASE_MS * 2 ** (failures - 2),
                          RETRY_MAX_MS
                      )),
        });
    };

    const pass = async (gen: number) => {
        const session = deps.session();
        const instanceId = session?.instanceId;
        if (!session || !instanceId) return;
        if (instanceId !== instance) {
            // Another server: it holds none of what the PC remembers.
            known.clear();
            instance = instanceId;
        }
        const live = { apiUrl: session.apiUrl, code: session.code, instanceId };
        const accounts = await deps.accounts();
        const listed = new Set<string>();
        for (const account of accounts) {
            for (const type of account.types) {
                if (gen !== generation) return;
                const key = `${account.pcId}\n${type}`;
                listed.add(key);
                try {
                    await one(live, account, type, key, gen);
                } catch (error) {
                    if (gen !== generation) return;
                    failed(key, account.remoteId);
                    deps.log(
                        `[hosted-catalog] ${type} of ${account.pcId}: ${describe(error)}`
                    );
                }
            }
        }
        // An account or a type gone: forgotten here too.
        for (const key of [...known.keys()])
            if (!listed.has(key)) known.delete(key);
    };

    const run = (): Promise<void> => {
        if (running) {
            again = true;
            return running;
        }
        const gen = generation;
        running = (async () => {
            try {
                do {
                    again = false;
                    await pass(gen);
                } while (again && gen === generation);
            } catch (error) {
                deps.log(`[hosted-catalog] ${describe(error)}`);
            } finally {
                running = undefined;
                // Asked again after a stop: a pass of the new run.
                if (again) {
                    again = false;
                    void run();
                }
            }
        })();
        return running;
    };

    const schedule = () => {
        if (timer) return;
        timer = setTimeout(() => {
            timer = undefined;
            void run();
        }, waitMs);
        timer.unref?.();
    };

    return {
        schedule,
        changed: () => {
            changes++;
            schedule();
        },
        refresh: (pcId, type) => {
            dirty.add(`${pcId}\n${type}`);
            // A pass at work runs once more after it, which reads this one.
            return run();
        },
        stop: () => {
            generation++;
            again = false;
            if (timer) clearTimeout(timer);
            timer = undefined;
            known.clear();
            dirty.clear();
            instance = undefined;
        },
        run,
        idle: async () => {
            while (running) await running;
        },
    };
}

/** The gzip of the pieces, made by zlib off the main thread, as they come. */
async function gzipParts(parts: readonly string[]): Promise<Buffer> {
    const out: Buffer[] = [];
    await pipeline(
        Readable.from(parts),
        createGzip({ level: CATALOG_GZIP_LEVEL }),
        async (source: AsyncIterable<Buffer>) => {
            for await (const chunk of source) out.push(chunk);
        }
    );
    return Buffer.concat(out);
}

const describe = (error: unknown) =>
    error instanceof Error ? error.message : String(error);

/** The accounts its server holds, with the types each one imports. */
async function catalogAccounts(): Promise<CatalogAccount[]> {
    const [shared, all] = await Promise.all([
        sharedXtreamAccounts(),
        playlists(),
    ]);
    const enabled = new Map(
        all.map((playlist) => [playlist._id, playlist.xtreamContentTypes])
    );
    return shared.map(({ pcId, remoteId }) => ({
        pcId,
        remoteId,
        types: normalizeXtreamContentTypes(enabled.get(pcId)).filter(
            isAuroraCatalogType
        ),
    }));
}

/**
 * Every row of the PC's screens, each marked by « French only »'s rule
 * whatever the PC's box (`phone-catalog.operations.ts`): the phone lists them
 * under its own box (3R-DIRECT-FR-TOUJOURS-F5, 8 Dec 2026).
 */
const workerCatalogDb: CatalogDb = {
    importStatus: (pcId, type) =>
        databaseWorkerClient.request<string | null>('DB_GET_APP_STATE', {
            key: `xtream-import-status:${pcId}:${type}`,
        }),
    categories: (pcId, type) =>
        databaseWorkerClient.request<unknown[]>('DB_GET_CATEGORIES', {
            playlistId: pcId,
            type: type === 'movie' ? 'movies' : type,
            languageMarks: true,
        }),
    content: (pcId, type) =>
        databaseWorkerClient.request<unknown[]>('DB_GET_CONTENT', {
            playlistId: pcId,
            type,
            languageMarks: true,
        }),
};

/** The push of the PC's server; started and stopped with it. */
export function hostedCatalogPush(
    session: () => CatalogPushSession | null | undefined
): CatalogPush {
    const push = createCatalogPush({
        session,
        accounts: catalogAccounts,
        db: workerCatalogDb,
        log: (message) => console.warn(message),
    });
    onCatalogImported(() => push.changed());
    // The live channels, a title removed or changed: grouped with the rest.
    onCatalogChanged(() => push.changed());
    // The PC's « French only » no longer changes it: each row is marked
    // whatever its box (3R-DIRECT-FR-TOUJOURS-F5).
    return push;
}
