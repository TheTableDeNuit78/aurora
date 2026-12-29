import { inject } from '@angular/core';
import {
    DASHBOARD_RAIL_DEFAULT_ORDER,
    type DashboardRailKey,
} from '@iptvnator/shared/interfaces';
import {
    DashboardRailWindow,
    injectFirstImageDrawn,
} from './dashboard-rail-first-cards';

/** The rows each place of the page's order holds, by their `testId`. */
export const DASHBOARD_RAIL_ROWS: Readonly<
    Record<DashboardRailKey, readonly string[]>
> = {
    continueWatching: ['dashboard-continue-watching-rail'],
    recentlyWatchedLive: ['dashboard-recent-live-rail'],
    upcomingEpisodes: [
        'dashboard-upcoming-rail',
        'dashboard-pc-films-rail',
        'dashboard-pc-library-rail',
    ],
    liveFavorites: ['dashboard-live-favorites-rail'],
    favoriteMoviesAndSeries: ['dashboard-favorite-vod-rail'],
    xtreamRecentlyAdded: [
        'dashboard-xtream-recently-added-rail',
        'dashboard-xtream-recent-series-rail',
    ],
    tmdbRecommendations: ['dashboard-tmdb-recommendations-rail'],
    tmdbTrending: ['dashboard-tmdb-trending-rail'],
};

/**
 * 5-ACCUEIL-RANGEES-SOUS-L-ECRAN-PAS-BATIES-F5: the height to keep for a place
 * of the page whose rows all stand under the window; null: build them. Even
 * with one card, such a row still built its title, its buttons and its menu
 * before the first image of a Home opened again.
 *
 * Told once, as the page opens: a row seen for the first time says where it
 * stands before that image is drawn, and would be taken away, then built again.
 */
export function injectDashboardRailsBelow(): (
    rail: DashboardRailKey
) => number | null {
    const shared = inject(DashboardRailWindow);
    const drawn = injectFirstImageDrawn();
    const rooms = new Map(
        DASHBOARD_RAIL_DEFAULT_ORDER.map((rail) => [
            rail,
            shared.roomBelow(DASHBOARD_RAIL_ROWS[rail]),
        ])
    );
    return (rail) => (drawn() ? null : (rooms.get(rail) ?? null));
}
