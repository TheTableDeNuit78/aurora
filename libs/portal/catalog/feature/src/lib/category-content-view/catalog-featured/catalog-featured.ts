/**
 * The featured title Aurora's Films and Series grids open on ("Films — B"
 * showcase, chosen by Hugo on 19 Sept. 2026 in the former Aurora): one title
 * above the "All items" grid, with its poster, a big title and a button to its
 * details.
 *
 * Adapted, not copied: the former Aurora picked it over the whole catalogue
 * with a request of its own. Here it is picked from the page the grid already
 * loaded — no extra IPC, no extra request, so opening a source costs nothing
 * more than before. The most recently added title that has artwork wins; with
 * no artwork anywhere, the first title still gets the banner (gradient only).
 */

/** The fields of a catalogue item the banner reads (Xtream and Stalker alike). */
export interface CatalogFeaturedSourceItem {
    title?: unknown;
    o_name?: unknown;
    name?: unknown;
    poster_url?: unknown;
    cover?: unknown;
    stream_icon?: unknown;
    added?: unknown;
    year?: unknown;
    rating?: unknown;
    rating_imdb?: unknown;
    [key: string]: unknown;
}

export interface CatalogFeatured<T extends CatalogFeaturedSourceItem> {
    readonly item: T;
    readonly title: string;
    readonly poster: string | null;
    /** Added in the last {@link CATALOG_FEATURED_NEW_DAYS} days. */
    readonly recentlyAdded: boolean;
    readonly year: string | null;
    readonly rating: string | null;
}

/** Past this many days a title is no longer "recently added" (former Aurora: 7). */
export const CATALOG_FEATURED_NEW_DAYS = 7;

const BLANK_ARTWORK = /(^|\/)blank-icon\.(?:png|jpe?g|webp|gif|svg)(?:[?#].*)?$/i;
const YEAR_IN_TITLE = /\((\d{4})\)\s*$/;

function text(value: unknown): string {
    return typeof value === 'string' || typeof value === 'number'
        ? String(value).trim()
        : '';
}

function artwork(item: CatalogFeaturedSourceItem): string | null {
    for (const value of [item.poster_url, item.cover, item.stream_icon]) {
        const url = text(value);
        if (url && !BLANK_ARTWORK.test(url)) return url;
    }
    return null;
}

/** Unix seconds (Xtream's `added`) or a date string (Stalker's); null when unreadable. */
function addedSeconds(value: unknown): number | null {
    const raw = text(value);
    if (!raw) return null;
    if (/^\d+$/.test(raw)) {
        const seconds = Number(raw);
        return seconds > 0 ? seconds : null;
    }
    const ms = Date.parse(raw);
    return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
}

function rating(item: CatalogFeaturedSourceItem): string | null {
    for (const value of [item.rating_imdb, item.rating]) {
        const parsed = Number.parseFloat(text(value));
        if (Number.isFinite(parsed) && parsed > 0) return parsed.toFixed(1);
    }
    return null;
}

function year(item: CatalogFeaturedSourceItem, title: string): string | null {
    const own = text(item.year);
    if (/^\d{4}$/.test(own)) return own;
    return YEAR_IN_TITLE.exec(title)?.[1] ?? null;
}

/**
 * The title to feature among `items`, or null for an empty list.
 * `nowSeconds` is passed in so the choice is a pure function of its inputs.
 */
export function pickCatalogFeatured<T extends CatalogFeaturedSourceItem>(
    items: readonly T[],
    nowSeconds: number
): CatalogFeatured<T> | null {
    if (items.length === 0) return null;

    let best: T | null = null;
    let bestAdded = -1;
    for (const item of items) {
        if (!artwork(item)) continue;
        const added = addedSeconds(item.added) ?? 0;
        if (best === null || added > bestAdded) {
            best = item;
            bestAdded = added;
        }
    }

    const item = best ?? items[0];
    const title = text(item.title) || text(item.o_name) || text(item.name);
    const added = addedSeconds(item.added);
    return {
        item,
        title,
        poster: artwork(item),
        recentlyAdded:
            added !== null &&
            added <= nowSeconds &&
            nowSeconds - added < CATALOG_FEATURED_NEW_DAYS * 86_400,
        year: year(item, title),
        rating: rating(item),
    };
}
