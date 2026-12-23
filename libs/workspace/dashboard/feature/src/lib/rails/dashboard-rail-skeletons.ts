import type { Signal } from '@angular/core';
import type {
    DashboardRailKey,
    DashboardRailsSettings,
} from '@iptvnator/shared/interfaces';
import {
    createRailSkeletonGates,
    DASHBOARD_RAIL_SKELETON_GRACE_MS,
} from './dashboard-skeleton-grace';

type Count = () => { readonly length: number };

/**
 * What the dashboard exposes for skeleton decisions; the rails component
 * satisfies it structurally, so the conditions live here rather than in that
 * (already oversized) component.
 */
export interface DashboardRailSkeletonHost {
    readonly dashboardRails: () => DashboardRailsSettings;
    readonly railOrder: () => readonly DashboardRailKey[];
    /** The rail the « recent content » skeleton waits for. */
    readonly recentContentRail: () => DashboardRailKey;
    readonly continueWatchingCards: Count;
    readonly liveFavoriteCards: Count;
    readonly recentLiveCards: Count;
    /** Idea 77; both already follow the row's own setting. */
    readonly upcoming: {
        readonly cards: Count;
        readonly expected: () => boolean;
    };
    readonly favoriteMoviesAndSeriesCards: Count;
    readonly xtreamRecentlyAddedCards: Count;
    readonly recommendationCards: Count;
    readonly trendingCards: Count;
    readonly showLiveFavoritesSkeleton: () => boolean;
    readonly showRecentContentSkeleton: () => boolean;
    readonly xtreamPlaylistCount: () => number;
    readonly data: {
        readonly xtreamRecentlyAddedLoading: () => boolean;
    };
    readonly recommendationsService: { readonly loading: () => boolean };
    readonly trendingService: { readonly loading: () => boolean };
}

export type DashboardRailSkeletonKey = DashboardRailKey | 'recentContent';

/**
 * Skeleton gates for the dashboard rails; the no-skeleton-above-visible-cards
 * rule reads the page's own order (idea 195), where « recent content » stands
 * just above the rail it waits for. Rails without their own skeleton are
 * listed with `loading: false` so they still count as "rendered below" for
 * the rails above them. Must be created in an injection context.
 */
export function createDashboardRailSkeletons(
    host: DashboardRailSkeletonHost
): Record<DashboardRailSkeletonKey, Signal<boolean>> {
    const rails = () => host.dashboardRails();
    const none = () => false;
    const order = (): readonly DashboardRailSkeletonKey[] => {
        const keys: DashboardRailSkeletonKey[] = [...host.railOrder()];
        keys.splice(keys.indexOf(host.recentContentRail()), 0, 'recentContent');
        return keys;
    };

    const entries: Parameters<
        typeof createRailSkeletonGates<DashboardRailSkeletonKey>
    >[0] = [
        [
            'continueWatching',
            {
                loading: none,
                rendered: () =>
                    rails().continueWatching &&
                    host.continueWatchingCards().length > 0,
            },
        ],
        [
            'recentlyWatchedLive',
            {
                loading: none,
                rendered: () =>
                    rails().recentlyWatchedLive &&
                    host.recentLiveCards().length > 0,
            },
        ],
        [
            'recentContent',
            { loading: () => host.showRecentContentSkeleton(), rendered: none },
        ],
        [
            'upcomingEpisodes',
            {
                loading: () => host.upcoming.expected(),
                rendered: () => host.upcoming.cards().length > 0,
            },
        ],
        [
            'liveFavorites',
            {
                loading: () => host.showLiveFavoritesSkeleton(),
                rendered: () =>
                    rails().liveFavorites &&
                    !host.showLiveFavoritesSkeleton() &&
                    host.liveFavoriteCards().length > 0,
            },
        ],
        [
            'favoriteMoviesAndSeries',
            {
                loading: none,
                rendered: () =>
                    rails().favoriteMoviesAndSeries &&
                    host.favoriteMoviesAndSeriesCards().length > 0,
            },
        ],
        [
            'xtreamRecentlyAdded',
            {
                loading: () =>
                    rails().xtreamRecentlyAdded &&
                    host.xtreamPlaylistCount() > 0 &&
                    host.data.xtreamRecentlyAddedLoading(),
                rendered: () =>
                    rails().xtreamRecentlyAdded &&
                    host.xtreamRecentlyAddedCards().length > 0,
            },
        ],
        [
            'tmdbRecommendations',
            {
                loading: () =>
                    rails().tmdbRecommendations &&
                    host.recommendationsService.loading(),
                rendered: () =>
                    rails().tmdbRecommendations &&
                    host.recommendationCards().length > 0,
            },
        ],
        [
            'tmdbTrending',
            {
                loading: () =>
                    rails().tmdbTrending && host.trendingService.loading(),
                rendered: () =>
                    rails().tmdbTrending && host.trendingCards().length > 0,
            },
        ],
    ];
    return createRailSkeletonGates(
        entries,
        DASHBOARD_RAIL_SKELETON_GRACE_MS,
        order
    );
}
