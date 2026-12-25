import type { PortalActivityItem } from '@iptvnator/shared/interfaces';

/**
 * What a home poster's star writes (4-7, Hugo's choice C121 2 c): the title
 * the host adds to or removes from the favorites, and the key the rail's
 * `favoriteKeys` is read by.
 */
export interface DashboardRailFavorite {
    key: string;
    item: PortalActivityItem;
}

/**
 * What a mark reads of a card: its favorite, which 4-7's cards may set to
 * null (no title the star can write); null and unset both mean no mark.
 */
export interface DashboardRailMarkedCard {
    readonly favorite?: DashboardRailFavorite | null;
}

/** A poster's two marks, as the rail's template reads them. */
export interface DashboardRailMarks {
    /** Its star lit: its title is among the favorites (4-7). */
    star(card: DashboardRailMarkedCard): boolean;
    /**
     * Its « VU » (C121 3, 4-8): a film whose key is among the watched
     * films; a series never, as in Séries.
     */
    seen(card: DashboardRailMarkedCard): boolean;
}

/**
 * The marks read from the rail's inputs, so a favorite or a film seen
 * changes one class, never the card list (moved out of the component at
 * the assembly of 16 Dec 2026: with 4-7, 4-8 and 4-26 b together it passed
 * the 400-line ceiling).
 */
export function dashboardRailMarks(
    favoriteKeys: () => ReadonlySet<string> | null,
    seenKeys: () => ReadonlySet<string> | null
): DashboardRailMarks {
    return {
        star: ({ favorite }) =>
            !!favorite?.key && !!favoriteKeys()?.has(favorite.key),
        seen: ({ favorite }) =>
            favorite?.item.type === 'movie' && !!seenKeys()?.has(favorite.key),
    };
}
