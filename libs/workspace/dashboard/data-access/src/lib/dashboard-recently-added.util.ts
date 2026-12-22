import type { GlobalRecentlyAddedItem } from '@iptvnator/services';
import type { PortalAddedItem } from '@iptvnator/shared/interfaces';
import { mapDbRecentlyAddedToItem, toTimestamp } from './dashboard-mappers';

/**
 * The Home page's two "new" rows, as the old Aurora had them (Hugo's choice
 * C48 A, 17 Nov 2026): « Nouveautés », the newest films, then « Nouvelles
 * séries », the newest series. `mixed` is what a single 'all' query used to
 * return, for the showcase, which keeps picking among both.
 */
export interface DashboardRecentlyAddedLists {
    readonly movies: PortalAddedItem[];
    readonly series: PortalAddedItem[];
    readonly mixed: PortalAddedItem[];
}

const byNewest = (left: PortalAddedItem, right: PortalAddedItem) =>
    toTimestamp(right.added_at) - toTimestamp(left.added_at);

/**
 * The database's merge key for an 'all' query
 * (content.operations.ts, getRecentlyAddedSortValue).
 */
function databaseSortValue(row: GlobalRecentlyAddedItem): number {
    const value = Number(row.added_at || row.added || 0);
    return Number.isFinite(value) ? value : 0;
}

/**
 * Splits the films and series asked for separately; the mixed list merges
 * them exactly as the database merged an 'all' query (films first, then a
 * stable sort on its key, cut at `limit`), so the showcase sees the same
 * titles as before.
 */
export function splitDashboardRecentlyAdded(
    movieRows: GlobalRecentlyAddedItem[],
    seriesRows: GlobalRecentlyAddedItem[],
    limit: number
): DashboardRecentlyAddedLists {
    const toItems = (rows: GlobalRecentlyAddedItem[]) =>
        rows.map((row) => mapDbRecentlyAddedToItem(row)).sort(byNewest);
    const mixedRows = [...movieRows, ...seriesRows]
        .sort(
            (left, right) => databaseSortValue(right) - databaseSortValue(left)
        )
        .slice(0, limit);
    return {
        movies: toItems(movieRows),
        series: toItems(seriesRows),
        mixed: toItems(mixedRows),
    };
}
