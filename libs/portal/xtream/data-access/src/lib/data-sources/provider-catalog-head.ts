import {
    normalizeXtreamServerUrl,
    type AuroraCatalogType,
    type XtreamCategory,
} from '@iptvnator/shared/interfaces';
import type {
    CategoryType,
    XtreamCredentials,
} from '../services/xtream-api.service';
import {
    PWA_CATALOG_OBJECT_STORE,
    type PwaCatalogStore,
} from './pwa-catalog-cache';
import type { PwaXtreamDataSource } from './pwa-xtream-data-source';
import type { XtreamPlaylistData } from './xtream-data-source.interface';

/** Rows are kept in parts of so many (`provider-catalog-kept` says why). */
export const ROWS_PER_PART = 1000;

/** As the day's update of the PC (`XTREAM_DAILY_UPDATE_MS`). */
export const PROVIDER_LISTS_DAY_MS = 24 * 60 * 60 * 1000;

/** Kept under the lists' key; the rows, under `<key>:<part>`. */
export interface KeptHead {
    readonly savedAt: number;
    readonly source: string;
    readonly categories: XtreamCategory[];
    readonly parts: number;
    /** How many rows; not said by lists kept before they were counted. */
    readonly rows?: number;
    /** A much shorter list, refused (`refuseShorter`): its rows, first when. */
    readonly short?: { readonly rows: number; readonly since: number };
}

export const keyOf = (playlistId: string, type: AuroraCatalogType): string =>
    `provider:${playlistId}:${type}`;

export const categoryTypeOf = (type: AuroraCatalogType): CategoryType =>
    type === 'movie' ? 'vod' : type;

export const credentialsOf = (
    playlist: XtreamPlaylistData
): XtreamCredentials => ({
    serverUrl: playlist.serverUrl,
    username: playlist.username,
    password: playlist.password,
    userAgent: playlist.userAgent?.trim() || undefined,
});

/** Whose lists these are: the account may be edited. Never the password. */
export const sourceOf = ({
    serverUrl,
    username,
}: Pick<XtreamCredentials, 'serverUrl' | 'username'>): string =>
    `${normalizeXtreamServerUrl(serverUrl)} ${username}`;

export function asHead(value: unknown): KeptHead | null {
    const head = value as Partial<KeptHead> | null | undefined;
    return typeof head?.savedAt === 'number' &&
        typeof head.source === 'string' &&
        typeof head.parts === 'number' &&
        head.parts > 0 &&
        Array.isArray(head.categories)
        ? (head as KeptHead)
        : null;
}

/** The categories of the lists kept on this phone, without their rows (4.35). */
export async function readProviderCategories(
    ...lists: Parameters<typeof readProviderHead>
): Promise<readonly XtreamCategory[] | null> {
    return (await readProviderHead(...lists))?.categories ?? null;
}

/** What says when they came. `null`: none, or another provider's. */
export async function readProviderHead(
    owner: Pick<PwaXtreamDataSource, 'getPlaylist'>,
    store: PwaCatalogStore,
    playlistId: string,
    type: AuroraCatalogType
): Promise<KeptHead | null> {
    const [database, playlist] = await Promise.all([
        store.open?.(),
        owner.getPlaylist(playlistId),
    ]);
    if (!database || !playlist) return null;
    return new Promise((resolve) => {
        const request = database
            .transaction(PWA_CATALOG_OBJECT_STORE, 'readonly')
            .objectStore(PWA_CATALOG_OBJECT_STORE)
            .get(keyOf(playlistId, type));
        request.onerror = () => resolve(null);
        request.onsuccess = () => {
            const head = asHead(request.result);
            resolve(head?.source === sourceOf(playlist) ? head : null);
        };
    });
}
