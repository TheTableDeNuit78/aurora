import type { AuroraCatalogType } from './aurora-catalog';
import type { XtreamCategory } from './xtream-category.interface';

// How the page of the phone's app keeps the provider's lists in IndexedDB
// (3.39, `provider-catalog-kept`): written once, for the page that writes them
// and for the worker that takes them into the app's database (4.12).

export const PWA_CATALOG_DB = 'aurora-catalog';
export const PWA_CATALOG_OBJECT_STORE = 'catalogs';

/** Kept under the lists' key; the rows, under `<key>:<part>`. */
export interface KeptHead {
    /** When the provider last gave them: the same ones, a day later, move it. */
    readonly savedAt: number;
    /** When their rows were written, once `savedAt` has moved without them. */
    readonly written?: number;
    readonly source: string;
    readonly categories: XtreamCategory[];
    readonly parts: number;
    /** How many rows; not said by lists kept before they were counted. */
    readonly rows?: number;
    /** A much shorter list, refused (`refuseShorter`): its rows, first when. */
    readonly short?: { readonly rows: number; readonly since: number };
}

export const keptListsKey = (
    playlistId: string,
    type: AuroraCatalogType
): string => `provider:${playlistId}:${type}`;

export function asKeptHead(value: unknown): KeptHead | null {
    const head = value as Partial<KeptHead> | null | undefined;
    return typeof head?.savedAt === 'number' &&
        typeof head.source === 'string' &&
        typeof head.parts === 'number' &&
        head.parts > 0 &&
        Array.isArray(head.categories)
        ? (head as KeptHead)
        : null;
}

/** Tells these rows from those before them. */
export const writtenAt = ({ savedAt, written }: KeptHead): number =>
    written ?? savedAt;

/** Where the app's database says which of these lists it holds, whole. */
export const phoneListsHeldKey = (
    playlistId: string,
    type: AuroraCatalogType
): string => `phone-lists-held:${playlistId}:${type}`;
