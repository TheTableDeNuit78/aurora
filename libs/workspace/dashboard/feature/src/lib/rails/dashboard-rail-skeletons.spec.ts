import {
    EnvironmentInjector,
    createEnvironmentInjector,
    signal,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
    DASHBOARD_RAIL_DEFAULT_ORDER,
    DEFAULT_DASHBOARD_RAILS_SETTINGS,
    type DashboardRailKey,
    type DashboardRailsSettings,
} from '@iptvnator/shared/interfaces';
import {
    createDashboardRailSkeletons,
    type DashboardRailSkeletonHost,
} from './dashboard-rail-skeletons';
import { DASHBOARD_RAIL_SKELETON_GRACE_MS as GRACE } from './dashboard-skeleton-grace';

function fakeHost() {
    const s = {
        rails: signal<DashboardRailsSettings>({
            ...DEFAULT_DASHBOARD_RAILS_SETTINGS,
            continueWatching: true,
            liveFavorites: true,
            recentlyWatchedLive: true,
            favoriteMoviesAndSeries: true,
            xtreamRecentlyAdded: true,
            tmdbRecommendations: true,
            tmdbTrending: true,
        }),
        order: signal<readonly DashboardRailKey[]>(
            DASHBOARD_RAIL_DEFAULT_ORDER
        ),
        recentLive: signal<unknown[]>([]),
        liveFavorites: signal<unknown[]>([]),
        liveFavoritesLoading: signal(false),
        recentContentLoading: signal(false),
        xtreamPlaylists: signal(0),
        xtreamLoading: signal(false),
        trendingLoading: signal(false),
    };
    const empty = () => [];
    const host: DashboardRailSkeletonHost = {
        dashboardRails: () => s.rails(),
        railOrder: () => s.order(),
        recentContentRail: () => 'continueWatching',
        continueWatchingCards: empty,
        liveFavoriteCards: () => s.liveFavorites(),
        recentLiveCards: () => s.recentLive(),
        favoriteMoviesAndSeriesCards: empty,
        xtreamRecentlyAddedCards: empty,
        recommendationCards: empty,
        trendingCards: empty,
        showLiveFavoritesSkeleton: () => s.liveFavoritesLoading(),
        showRecentContentSkeleton: () => s.recentContentLoading(),
        xtreamPlaylistCount: () => s.xtreamPlaylists(),
        data: {
            xtreamRecentlyAddedLoading: () => s.xtreamLoading(),
        },
        recommendationsService: { loading: () => false },
        trendingService: { loading: () => s.trendingLoading() },
    };
    const injector = createEnvironmentInjector(
        [],
        TestBed.inject(EnvironmentInjector)
    );
    const gates = injector.runInContext(() =>
        createDashboardRailSkeletons(host)
    );
    const settle = (ms = 0) => {
        TestBed.tick();
        jest.advanceTimersByTime(ms);
        TestBed.tick();
    };
    return { s, gates, settle };
}

describe('createDashboardRailSkeletons', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    // Idea 195: « below » follows the page's own order.
    it('suppresses the live favorites skeleton once a row he put below it has cards, not one above it', () => {
        const waits = (order: readonly DashboardRailKey[]) => {
            const { s, gates, settle } = fakeHost();
            s.order.set(order);
            s.recentLive.set([{}]);
            s.liveFavoritesLoading.set(true);
            settle(GRACE);
            return gates.liveFavorites();
        };

        // In the order of origin, the channels watched last stand above.
        expect(waits(DASHBOARD_RAIL_DEFAULT_ORDER)).toBe(true);
        expect(
            waits([
                'liveFavorites',
                ...DASHBOARD_RAIL_DEFAULT_ORDER.filter(
                    (key) => key !== 'liveFavorites'
                ),
            ])
        ).toBe(false);
    });

    // The list had kept the order of before 17 Nov 2026: on a slow base, the
    // skeleton opened above favourites already there and pushed them down.
    it('never opens the skeleton of what to resume above rows already there', () => {
        const waits = (order: readonly DashboardRailKey[]) => {
            const { s, gates, settle } = fakeHost();
            s.order.set(order);
            s.liveFavorites.set([{}]);
            s.recentContentLoading.set(true);
            settle(GRACE);
            return gates.recentContent();
        };

        expect(waits(DASHBOARD_RAIL_DEFAULT_ORDER)).toBe(false);
        // « Reprendre » put last: nothing is under it to push.
        expect(
            waits([
                ...DASHBOARD_RAIL_DEFAULT_ORDER.filter(
                    (key) => key !== 'continueWatching'
                ),
                'continueWatching',
            ])
        ).toBe(true);
    });

    it('shows the live favorites skeleton on a slow load when nothing below has cards', () => {
        const { s, gates, settle } = fakeHost();
        s.liveFavoritesLoading.set(true);
        settle(GRACE);

        expect(gates.liveFavorites()).toBe(true);
    });

    it('never shows the Xtream skeleton without an Xtream playlist', () => {
        const { s, gates, settle } = fakeHost();
        s.xtreamLoading.set(true);
        settle(GRACE);
        expect(gates.xtreamRecentlyAdded()).toBe(false);

        s.xtreamLoading.set(false);
        settle();
        s.xtreamPlaylists.set(1);
        s.xtreamLoading.set(true);
        settle(GRACE);
        expect(gates.xtreamRecentlyAdded()).toBe(true);
    });

    it('ignores loading rails whose rail setting is disabled', () => {
        const { s, gates, settle } = fakeHost();
        s.rails.update((rails) => ({ ...rails, tmdbTrending: false }));
        s.trendingLoading.set(true);
        settle(GRACE);

        expect(gates.tmdbTrending()).toBe(false);
    });
});
