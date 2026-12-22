import type { XtreamStore } from '@iptvnator/portal/xtream/data-access';
import {
    type PortalAddedItem,
    toXtreamRecentlyAddedTimestamp,
    type XtreamSerieItem,
    type XtreamVodStream,
} from '@iptvnator/shared/interfaces';

/** A title of the account's store: a film or a series, as listed. */
export type CatalogStoreRow = XtreamVodStream | XtreamSerieItem;

/**
 * One of the store's lists, with the account it was read for
 * (`vodStreamsPlaylistId`, `serialStreamsPlaylistId`): the account is the
 * list's, its rows do not name it.
 */
export interface CatalogStoreList {
    readonly playlistId: string | null;
    readonly rows: readonly CatalogStoreRow[];
}

/** The store's lists the showcase reads, one per type. */
export type CatalogStoreLists = Pick<
    InstanceType<typeof XtreamStore>,
    | 'vodStreamsPlaylistId'
    | 'serialStreamsPlaylistId'
    | 'getVisibleContentByType'
>;

/** The fields a provider's list row may carry, films and series alike. */
interface RowFields {
    readonly name?: unknown;
    readonly stream_id?: unknown;
    readonly series_id?: unknown;
    readonly stream_icon?: unknown;
    readonly cover?: unknown;
    readonly backdrop_path?: unknown;
    readonly added?: unknown;
    readonly last_modified?: unknown;
    readonly category_id?: unknown;
}

interface Ranked {
    readonly row: RowFields;
    readonly listFor: string;
    readonly id: number;
    /** When it was added, in ms; 0 when its list does not say. */
    readonly at: number;
}

const text = (value: unknown): string =>
    typeof value === 'string' ? value.trim() : '';

function providerId(value: unknown): number | null {
    const id =
        typeof value === 'number'
            ? value
            : typeof value === 'string' && value.trim()
              ? Number(value)
              : Number.NaN;
    return Number.isFinite(id) ? id : null;
}

/**
 * The first address of the list's wide images (`backdrop_path`, a list or
 * one address), the database's rule (`seriesListBackdrop`): a blank first
 * one does not hide the next.
 */
function firstBackdrop(value: unknown): string | undefined {
    const addresses: unknown[] = Array.isArray(value) ? value : [value];
    for (const address of addresses) {
        const trimmed = text(address);
        if (trimmed) return trimmed;
    }
    return undefined;
}

/**
 * When the title was added, as the database dates it
 * (`content.operations.ts`): a series by its list's last change first
 * (`get_series` states no `added`), a film by `added` first.
 */
function addedAt(
    row: RowFields,
    type: 'movie' | 'series',
    now: number
): number {
    const stated =
        type === 'series'
            ? row.last_modified || row.added
            : row.added || row.last_modified;
    return toXtreamRecentlyAddedTimestamp(stated, now);
}

function toAddedItem(
    { row, listFor, id, at }: Ranked,
    type: 'movie' | 'series'
): PortalAddedItem {
    const category = row.category_id;
    return {
        id,
        title: text(row.name),
        type,
        source: 'xtream',
        playlist_id: listFor,
        category_id:
            typeof category === 'number' || typeof category === 'string'
                ? category
                : '',
        xtream_id: id,
        poster_url: text(row.stream_icon) || text(row.cover) || undefined,
        backdrop_url: firstBackdrop(row.backdrop_path),
        added_at: at > 0 ? new Date(at).toISOString() : '',
    };
}

/**
 * Films' or Series' newest titles of `playlistId`, from the account's store
 * (T-CATALOGUE-A: the catalogue database is the desktop app's only): the
 * rows of its lists read for this account, the newest first — the titles
 * with no date after, in the store's order —, `limit` of them, each made a
 * title of the newest additions as the database makes its rows
 * (`mapDbRecentlyAddedToItem`). One pass, keeping the `limit` newest: a
 * catalogue of tens of thousands of titles is never sorted whole.
 */
export function storeRowsToAddedItems(
    lists: readonly CatalogStoreList[],
    playlistId: string,
    type: 'movie' | 'series',
    limit: number
): PortalAddedItem[] {
    if (limit <= 0) {
        return [];
    }
    const now = Date.now();
    // The newest first; among equal dates, the store's order.
    const kept: Ranked[] = [];
    for (const list of lists) {
        // Only the lists read for this account: never another's titles.
        const listFor = list.playlistId;
        if (listFor !== playlistId) {
            continue;
        }
        for (const listed of list.rows) {
            const row: RowFields = listed;
            const id = providerId(
                type === 'series' ? row.series_id : row.stream_id
            );
            if (id === null || !text(row.name)) {
                continue;
            }
            const at = addedAt(row, type, now);
            if (kept.length >= limit && at <= kept[kept.length - 1].at) {
                continue;
            }
            let low = 0;
            let high = kept.length;
            while (low < high) {
                const middle = (low + high) >>> 1;
                if (kept[middle].at >= at) low = middle + 1;
                else high = middle;
            }
            kept.splice(low, 0, { row, listFor, id, at });
            if (kept.length > limit) kept.pop();
        }
    }
    return kept.map((ranked) => toAddedItem(ranked, type));
}

/**
 * The grid's list of a type, as the page shows it — « French only »
 * applied on the phone (3R-TEL-LANGUE-CONTENU-F5): a « DE - … » the grid
 * hides never heads the showcase. The same array while nothing changes.
 */
function gridRows(
    store: CatalogStoreLists,
    type: 'vod' | 'series'
): readonly CatalogStoreRow[] {
    return store.getVisibleContentByType()(
        type
    ) as unknown as readonly CatalogStoreRow[];
}

/**
 * Reads the store's titles for the showcase, again only when the store's
 * list has changed: the grid's next page asks again (`revision`), and the
 * same list gives the same titles, the same array.
 */
export function createStoreTitlesReader(limit: number) {
    let last: {
        readonly rows: readonly CatalogStoreRow[];
        readonly key: string;
        readonly items: PortalAddedItem[];
    } | null = null;
    return (
        store: CatalogStoreLists,
        playlistId: string,
        contentType: 'vod' | 'series'
    ): PortalAddedItem[] => {
        const list: CatalogStoreList =
            contentType === 'series'
                ? {
                      playlistId: store.serialStreamsPlaylistId(),
                      rows: gridRows(store, 'series'),
                  }
                : {
                      playlistId: store.vodStreamsPlaylistId(),
                      rows: gridRows(store, 'vod'),
                  };
        const key = [list.playlistId, playlistId, contentType].join('\u0000');
        if (last?.rows === list.rows && last.key === key) {
            return last.items;
        }
        const type = contentType === 'series' ? 'series' : 'movie';
        const items = storeRowsToAddedItems([list], playlistId, type, limit);
        last = { rows: list.rows, key, items };
        return items;
    };
}
