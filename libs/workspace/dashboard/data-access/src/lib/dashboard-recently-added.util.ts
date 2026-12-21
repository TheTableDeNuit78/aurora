import type { GlobalRecentlyAddedItem } from '@iptvnator/services';
import type { PortalAddedItem } from '@iptvnator/shared/interfaces';
import { mapDbRecentlyAddedToItem, toTimestamp } from './dashboard-mappers';

/**
 * The Home page's two "new" rows, as the old Aurora had them (Hugo's choice
 * C48 A, 17 Nov 2026): « Nouveautés », the newest films, then « Nouvelles
 * séries », the newest series.
 */
export interface DashboardRecentlyAddedLists {
    readonly movies: PortalAddedItem[];
    readonly series: PortalAddedItem[];
}

const byNewest = (left: PortalAddedItem, right: PortalAddedItem) =>
    toTimestamp(right.added_at) - toTimestamp(left.added_at);

/** The films and series asked for separately, each newest first. */
export function splitDashboardRecentlyAdded(
    movieRows: GlobalRecentlyAddedItem[],
    seriesRows: GlobalRecentlyAddedItem[]
): DashboardRecentlyAddedLists {
    const toItems = (rows: GlobalRecentlyAddedItem[]) =>
        rows.map((row) => mapDbRecentlyAddedToItem(row)).sort(byNewest);
    return {
        movies: toItems(movieRows),
        series: toItems(seriesRows),
    };
}
