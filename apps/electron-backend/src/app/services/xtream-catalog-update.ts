import {
    XTREAM_CLIENT_USER_AGENT,
    normalizeXtreamServerUrl,
    type ElectronBridgePortalContentType,
    type XtreamCatalogSyncResult,
    type XtreamCatalogUpdateOutcome,
    type XtreamCatalogUpdateRequest,
    type XtreamCatalogUpdateTypeOutcome,
} from '@iptvnator/shared/interfaces';
import { requestWithValidatedRedirects } from '../util/validated-axios';

/**
 * R5 (C207 b, Hugo, 29 Nov 2026; « Actualiser », C216 a): one Xtream account's
 * catalogs updated by difference. The main process asks the provider's lists
 * and hands their bytes, unread, to the database worker, which reads and
 * applies them (as the series backdrop fill does, C158 a): the lists never
 * reach the renderer, and this thread never parses tens of megabytes.
 *
 * Every list is asked before anything changes. A list that fails, comes back
 * empty or is not a list changes nothing of its catalog; the others still
 * apply.
 */

/** The two lists of each catalog, as the import asks them. */
export const XTREAM_CATALOG_LISTS = {
    live: ['get_live_categories', 'get_live_streams'],
    movie: ['get_vod_categories', 'get_vod_streams'],
    series: ['get_series_categories', 'get_series'],
} as const;

/** A list of 31.4 MB took 3.4 s at Hugo's provider (27 Nov 2026): room for a slow evening. */
const LIST_TIMEOUT_MS = 120_000;

/** The server answered, with an error about the account or the request: no other address is tried. */
export class XtreamListAnswerError extends Error {
    constructor(readonly status: number) {
        super(`HTTP ${status}`);
        this.name = 'XtreamListAnswerError';
    }
}

export interface XtreamCatalogUpdateDeps {
    /** The provider's answer as it came: the worker reads it, not this thread. */
    readonly readList: (url: string, userAgent: string) => Promise<Uint8Array>;
    readonly sync: (
        playlistId: string,
        type: ElectronBridgePortalContentType,
        categories: Uint8Array,
        streams: Uint8Array,
        /** Hugo's « Appliquer quand même » for this catalog (C221 c). */
        acceptShrunk: boolean
    ) => Promise<XtreamCatalogSyncResult>;
    /** Never given an address: they carry the account's password. */
    readonly log: (message: string) => void;
}

export function xtreamListUrl(
    server: string,
    request: Pick<XtreamCatalogUpdateRequest, 'username' | 'password'>,
    action: string
): string {
    const url = new URL(`${normalizeXtreamServerUrl(server)}/player_api.php`);
    url.searchParams.append('username', request.username.trim());
    url.searchParams.append('password', request.password.trim());
    url.searchParams.append('action', action);
    return url.toString();
}

/** The account's addresses, the one asked first in front, each once. */
function addressesOf(request: XtreamCatalogUpdateRequest): string[] {
    const addresses: string[] = [];
    for (const address of [request.url, ...(request.fallbackUrls ?? [])]) {
        try {
            const normalized = normalizeXtreamServerUrl(address);
            if (normalized && !addresses.includes(normalized))
                addresses.push(normalized);
        } catch {
            // Not an address: skipped.
        }
    }
    return addresses;
}

function describe(error: unknown): string {
    // An axios error carries its request, and so the password: its name only.
    if (error instanceof XtreamListAnswerError) return error.message;
    const code = (error as { code?: unknown } | null)?.code;
    return typeof code === 'string'
        ? code
        : error instanceof Error
          ? error.name
          : 'unknown';
}

export async function updateXtreamCatalog(
    request: XtreamCatalogUpdateRequest,
    deps: XtreamCatalogUpdateDeps
): Promise<XtreamCatalogUpdateOutcome> {
    const addresses = addressesOf(request);
    const userAgent = request.userAgent?.trim() || XTREAM_CLIENT_USER_AGENT;
    let serving = 0;
    let silent = addresses.length === 0;

    // The address that served last is asked first; one that does not answer
    // at all passes to the next (C96-2 B). Every address silent: the account
    // is down, and its other lists are not asked.
    const read = async (action: string): Promise<Uint8Array> => {
        let lastError: unknown = new Error('No address');
        for (let at = serving; at < addresses.length; at++) {
            try {
                const bytes = await deps.readList(
                    xtreamListUrl(addresses[at], request, action),
                    userAgent
                );
                serving = at;
                return bytes;
            } catch (error) {
                if (error instanceof XtreamListAnswerError) throw error;
                lastError = error;
            }
        }
        silent = true;
        throw lastError;
    };

    const outcomes = new Map<
        ElectronBridgePortalContentType,
        XtreamCatalogUpdateTypeOutcome
    >();
    const downloaded: Array<{
        type: ElectronBridgePortalContentType;
        categories: Uint8Array;
        streams: Uint8Array;
    }> = [];
    const types = [...new Set(request.types)].filter(
        (type) => type in XTREAM_CATALOG_LISTS
    );
    for (const type of types) {
        if (silent) {
            outcomes.set(type, { type, downloaded: false });
            continue;
        }
        const [categoriesAction, streamsAction] = XTREAM_CATALOG_LISTS[type];
        try {
            const categories = await read(categoriesAction);
            const streams = await read(streamsAction);
            downloaded.push({ type, categories, streams });
        } catch (error) {
            deps.log(
                `[Catalog update] ${type} of ${request.playlistId} not downloaded (${describe(error)}); kept as it was.`
            );
            outcomes.set(type, { type, downloaded: false });
        }
    }
    const acceptShrunk = new Set(request.acceptShrunk ?? []);
    for (const { type, categories, streams } of downloaded) {
        const result = await deps.sync(
            request.playlistId,
            type,
            categories,
            streams,
            acceptShrunk.has(type)
        );
        outcomes.set(type, { type, downloaded: true, ...result });
    }
    return {
        types: types.map(
            (type) => outcomes.get(type) as XtreamCatalogUpdateTypeOutcome
        ),
        ...(serving > 0 ? { servedBy: addresses[serving] } : {}),
    };
}

/** One list, its bytes as they came. */
export async function readXtreamList(
    url: string,
    userAgent: string
): Promise<Uint8Array> {
    const response = await requestWithValidatedRedirects<ArrayBuffer>(
        url,
        {
            method: 'GET',
            headers: { 'User-Agent': userAgent, Accept: 'application/json' },
            responseType: 'arraybuffer',
            timeout: LIST_TIMEOUT_MS,
            validateStatus: (status) => status < 500,
        },
        { allowPrivateNetworks: true }
    );
    if (response.status >= 400)
        throw new XtreamListAnswerError(response.status);
    const data = response.data as ArrayBuffer | Uint8Array;
    return data instanceof Uint8Array ? data : new Uint8Array(data);
}
