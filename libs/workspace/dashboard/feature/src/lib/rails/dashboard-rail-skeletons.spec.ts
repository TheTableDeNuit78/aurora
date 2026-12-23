import {
    EnvironmentInjector,
    createEnvironmentInjector,
    signal,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
    DEFAULT_DASHBOARD_RAILS_SETTINGS,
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
        recentLive: signal<unknown[]>([]),
        recentContentLoading: signal(false),
        upcoming: signal<unknown[]>([]),
        upcomingExpected: signal(false),
        liveFavoritesLoading: signal(false),
        favoriteVod: signal<unknown[]>([]),
        xtreamPlaylists: signal(0),
        xtreamLoading: signal(false),
        trendingLoading: signal(false),
    };
    const empty = () => [];
    const host: DashboardRailSkeletonHost = {
        dashboardRails: () => s.rails(),
        continueWatchingCards: empty,
        liveFavoriteCards: empty,
        recentLiveCards: () => s.recentLive(),
        upcoming: {
            cards: () => s.upcoming(),
            expected: () => s.upcomingExpected(),
        },
        favoriteMoviesAndSeriesCards: () => s.favoriteVod(),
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

    // The order of the page: what he resumes, his series' week (idea 77),
    // then his favorites (Hugo, 17 Nov 2026 at 20:22: « les trucs reprendre
    // (direct , film et series ) il faudrait le smettres tout en haut »).
    it('keeps the places under the channels watched last while these are there already', () => {
        const { s, gates, settle } = fakeHost();
        s.recentLive.set([{}]);
        s.upcomingExpected.set(true);
        s.liveFavoritesLoading.set(true);
        settle(GRACE);

        expect([gates.upcoming(), gates.liveFavorites()]).toEqual([true, true]);

        s.upcoming.set([{}]);
        s.upcomingExpected.set(false);
        settle();
        expect(gates.upcoming()).toBe(false);
    });

    it('keeps no place above his favorites once these are there', () => {
        const { s, gates, settle } = fakeHost();
        s.favoriteVod.set([{}]);
        s.recentContentLoading.set(true);
        s.upcomingExpected.set(true);
        s.liveFavoritesLoading.set(true);
        settle(GRACE);

        expect([
            gates.recentContent(),
            gates.upcoming(),
            gates.liveFavorites(),
        ]).toEqual([false, false, false]);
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
