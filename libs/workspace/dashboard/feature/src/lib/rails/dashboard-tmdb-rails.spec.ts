import {
    EnvironmentInjector,
    createEnvironmentInjector,
    signal,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { announceContentLanguageChange } from '@iptvnator/services';
import { XTREAM_CATALOG_CHANGED_EVENT } from '@iptvnator/services/xtream-daily-refresh';
import type { CatalogTitleMatch } from '@iptvnator/shared/interfaces';
import {
    connectDashboardTmdbRails,
    dashboardTmdbCardCatalog,
    dashboardTmdbCardSubtitle,
    type DashboardTmdbRailsHost,
} from './dashboard-tmdb-rails';

// Window 5, 22 Nov 2026: « Claws » on « Recommandations pour toi », with no
// « FR » and no year, while every other card of « FR - Claws (2017) (US) »
// has both (`INVENTAIRE.md:33`: « Leurs cartes doivent avoir le style des
// autres »).
describe('dashboardTmdbCardCatalog', () => {
    const match: CatalogTitleMatch = {
        queryTitle: 'Claws',
        playlistId: 'xt',
        playlistName: 's',
        categoryId: 7,
        xtreamId: 5700,
        type: 'series',
        trailingYear: 2017,
        catalogTitle: 'FR - Claws (2017) (US)',
        catalogCategoryId: 888,
    };
    const countries = { apart: new Set(['us']), language: 'fr' } as never;

    function lookups() {
        return {
            titleCountries: jest.fn(() => countries),
            categoryName: jest.fn(() => 'FR - Séries US'),
        };
    }

    it('writes a matched card from the catalog title, its countries and its category', () => {
        const l = lookups();
        expect(dashboardTmdbCardCatalog('Claws', match, l)).toEqual({
            title: 'FR - Claws (2017) (US)',
            titleCountries: countries,
            categoryName: 'FR - Séries US',
        });
        expect(l.titleCountries).toHaveBeenCalledWith('xt', 'series');
        // The category by its row id, as every other card asks it.
        expect(l.categoryName).toHaveBeenCalledWith({
            title: 'FR - Claws (2017) (US)',
            playlist_id: 'xt',
            type: 'series',
            category_id: 888,
        });
    });

    it('keeps the TMDB name for a card with no match, or a match without the catalog title', () => {
        const l = lookups();
        expect(dashboardTmdbCardCatalog('L’Odyssée', null, l)).toEqual({
            title: 'L’Odyssée',
        });
        const older = { ...match, catalogTitle: undefined };
        expect(dashboardTmdbCardCatalog('Claws', older, l)).toEqual({
            title: 'Claws',
        });
        expect(l.titleCountries).not.toHaveBeenCalled();
        expect(l.categoryName).not.toHaveBeenCalled();
    });
});

// Hugo, 17 Nov 2026 at 20:26: the stars and the year stay on the title's
// page, not under its name (his capture showed « 2015 · ★ 7.3 · s »).
describe('dashboardTmdbCardSubtitle', () => {
    it('shows neither the year nor the rating, only the name above it', () => {
        expect(dashboardTmdbCardSubtitle('s', false)).toBeUndefined();
        expect(dashboardTmdbCardSubtitle(null, false)).toBeUndefined();
    });

    it('names the account only when there is more than one, as « Nouveautés »', () => {
        expect(dashboardTmdbCardSubtitle('Salon', true)).toBe('Salon');
        expect(dashboardTmdbCardSubtitle(null, true)).toBeUndefined();
        expect(dashboardTmdbCardSubtitle('  ', true)).toBeUndefined();
    });
});

function connect() {
    const state = {
        trending: signal(true),
        recommendations: signal(true),
        favoritesLoaded: signal(false),
        continueWatchingSettled: signal(false),
        recentVod: signal<unknown[]>([]),
        /** TMDB and the title matching (the phone's: its PC's relay). */
        available: signal(true),
    };
    const trendingLoad = jest.fn(() => Promise.resolve());
    const recommendationsLoad = jest.fn(() => Promise.resolve());
    const host: DashboardTmdbRailsHost = {
        dashboardRails: () => ({
            tmdbTrending: state.trending(),
            tmdbRecommendations: state.recommendations(),
        }),
        languageTick: () => 0,
        data: {
            globalFavoritesLoaded: () => state.favoritesLoaded(),
            continueWatchingSettled: () => state.continueWatchingSettled(),
            globalRecentVodItems: () => state.recentVod(),
            globalFavoriteItems: () => [],
            playlists: () => [],
        },
        trendingService: {
            load: trendingLoad,
            get isAvailable() {
                return state.available();
            },
        },
        recommendationsService: {
            load: recommendationsLoad,
            get isAvailable() {
                return state.available();
            },
        },
    };
    const injector = createEnvironmentInjector(
        [],
        TestBed.inject(EnvironmentInjector)
    );
    injector.runInContext(() => connectDashboardTmdbRails(host));
    TestBed.tick();
    return { state, trendingLoad, recommendationsLoad, injector };
}

describe('connectDashboardTmdbRails', () => {
    it('keeps both title matches back until Continue Watching has settled', () => {
        const { state, trendingLoad, recommendationsLoad } = connect();

        state.favoritesLoaded.set(true);
        TestBed.tick();

        // Favorites alone used to start the matches, which then held the
        // DB worker while the playback positions waited behind them.
        expect(trendingLoad).not.toHaveBeenCalled();
        expect(recommendationsLoad).not.toHaveBeenCalled();

        state.continueWatchingSettled.set(true);
        TestBed.tick();

        expect(trendingLoad).toHaveBeenCalledTimes(1);
        expect(recommendationsLoad).toHaveBeenCalledTimes(1);
    });

    it('waits for the favorites as well', () => {
        const { state, trendingLoad, recommendationsLoad } = connect();

        state.continueWatchingSettled.set(true);
        TestBed.tick();

        expect(trendingLoad).not.toHaveBeenCalled();
        expect(recommendationsLoad).not.toHaveBeenCalled();
    });

    it('never loads a rail the user turned off', () => {
        const { state, trendingLoad, recommendationsLoad } = connect();
        state.trending.set(false);
        state.recommendations.set(false);

        state.favoritesLoaded.set(true);
        state.continueWatchingSettled.set(true);
        TestBed.tick();

        expect(trendingLoad).not.toHaveBeenCalled();
        expect(recommendationsLoad).not.toHaveBeenCalled();
    });

    it('reloads recommendations when the history changes, trending only once', () => {
        const { state, trendingLoad, recommendationsLoad } = connect();
        state.favoritesLoaded.set(true);
        state.continueWatchingSettled.set(true);
        TestBed.tick();

        state.recentVod.set([{ id: 1 }]);
        TestBed.tick();

        expect(trendingLoad).toHaveBeenCalledTimes(1);
        expect(recommendationsLoad).toHaveBeenCalledTimes(2);
    });

    // Hugo, 17 Nov 2026 at 20:30: « se met a jour direct ».
    it('loads both rails again when "French content only" changes', () => {
        const { state, trendingLoad, recommendationsLoad } = connect();
        state.favoritesLoaded.set(true);
        state.continueWatchingSettled.set(true);
        TestBed.tick();

        announceContentLanguageChange();
        TestBed.tick();

        expect(trendingLoad).toHaveBeenCalledTimes(2);
        expect(recommendationsLoad).toHaveBeenCalledTimes(2);

        // 3.51: in the phone app, so do new lists, the Home still open.
        const app = globalThis as { AuroraPhone?: unknown };
        app.AuroraPhone = { tell: jest.fn() };
        window.dispatchEvent(new Event(XTREAM_CATALOG_CHANGED_EVENT));
        delete app.AuroraPhone;
        TestBed.tick();
        expect(trendingLoad).toHaveBeenCalledTimes(3);
        expect(recommendationsLoad).toHaveBeenCalledTimes(3);
    });

    // 3R-TEL-ACCUEIL-TMDB-F5: on a phone, TMDB is its PC's, known once the
    // relay answered — maybe after the home's own data. Before, the rails
    // stayed away until the next visit to the home.
    it('loads both rails once TMDB comes, after the home', () => {
        const { state, trendingLoad, recommendationsLoad } = connect();
        state.available.set(false);
        state.favoritesLoaded.set(true);
        state.continueWatchingSettled.set(true);
        TestBed.tick();

        expect(trendingLoad).not.toHaveBeenCalled();
        expect(recommendationsLoad).not.toHaveBeenCalled();

        state.available.set(true);
        TestBed.tick();

        expect(trendingLoad).toHaveBeenCalledTimes(1);
        expect(recommendationsLoad).toHaveBeenCalledTimes(1);
    });
});
