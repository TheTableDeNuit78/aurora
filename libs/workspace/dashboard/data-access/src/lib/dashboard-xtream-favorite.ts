import type { PortalActivityItem } from '@iptvnator/shared/interfaces';

/**
 * The key of an Xtream favorite: its account, its kind and the provider's
 * id — what `DashboardDataService.isXtreamFavorite` compares, written once
 * for every star of the home page.
 */
export function xtreamFavoriteKey(
    item: Pick<PortalActivityItem, 'playlist_id' | 'type' | 'xtream_id'>
): string {
    return `${item.playlist_id}|${item.type}|${String(item.xtream_id)}`;
}

/** What a home poster's star writes, and the key its state is read by. */
export interface DashboardXtreamFavoriteTarget {
    key: string;
    item: PortalActivityItem;
}

/**
 * A home poster's star (4-7, the old Aurora's `.cardFav`; Hugo's choice
 * C121 2 c): an Xtream film or series `toggleXtreamFavorite` can write — an
 * account and a provider id —; null for anything else (a channel, a Stalker
 * or M3U title), which gets no star, as the showcase gives it none.
 */
export function dashboardXtreamFavoriteTarget(
    item: PortalActivityItem
): DashboardXtreamFavoriteTarget | null {
    const xtreamId = Number(item.xtream_id);
    const writable =
        item.source === 'xtream' &&
        (item.type === 'movie' || item.type === 'series') &&
        !!item.playlist_id &&
        Number.isFinite(xtreamId) &&
        xtreamId > 0;
    return writable ? { key: xtreamFavoriteKey(item), item } : null;
}
