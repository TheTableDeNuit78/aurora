import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatSnackBar } from '@angular/material/snack-bar';
import { Router } from '@angular/router';
import { TranslateService } from '@ngx-translate/core';
import { Subject } from 'rxjs';
import { RuntimeCapabilitiesService, SettingsStore } from '@iptvnator/services';
import { DialogService } from '@iptvnator/ui/components';
import { WORKSPACE_SHELL_ACTIONS } from '@iptvnator/workspace/shell/util';
import {
    DashboardDataService,
    DashboardRecommendationsService,
    DashboardTrendingService,
    DashboardUpcomingService,
    type DashboardFavoriteItem,
    type DashboardRecentlyAddedItem,
    type DashboardTrendingItem,
} from '@iptvnator/workspace/dashboard/data-access';
import { DashboardLiveEpgPresenter } from './dashboard-live-epg.presenter';
import { WorkspaceDashboardRailsComponent } from './workspace-dashboard-rails.component';

// 4-7 (Hugo's choice C121 2 c, 24 Nov 2026: « 2, C »): the old star on the
// home posters of an Xtream film or series — « Favoris », « Nouveautés »,
// the TMDB rows —, written as the showcase's star writes.
describe('dashboard posters’ star (4-7)', () => {
    const favorite = (
        id: number,
        extra: Partial<DashboardFavoriteItem> = {}
    ): DashboardFavoriteItem => ({
        id,
        favorite_id: id,
        title: `FR - Saved ${id}`,
        type: 'movie',
        playlist_id: 'p1',
        category_id: '1',
        xtream_id: id,
        added_at: '2026-12-01',
        source: 'xtream',
        ...extra,
    });
    const added = (
        id: number,
        extra: Partial<DashboardRecentlyAddedItem> = {}
    ): DashboardRecentlyAddedItem => ({
        id,
        title: `FR - New ${id}`,
        type: 'movie',
        playlist_id: 'p1',
        playlist_name: 'Mock Xtream Portal',
        category_id: '1',
        xtream_id: id,
        added_at: '2026-01-01T00:00:00.000Z',
        source: 'xtream',
        ...extra,
    });
    const trending = {
        tmdbId: 438631,
        mediaType: 'movie',
        title: 'Dune',
        posterUrl: 'https://image.tmdb.org/dune.jpg',
        match: {
            queryTitle: 'Dune',
            playlistId: 'p1',
            playlistName: 'Mock Xtream Portal',
            categoryId: 12,
            xtreamId: 42,
            type: 'movie',
            trailingYear: null,
            catalogTitle: 'FR - Dune (2021)',
        },
    } as unknown as DashboardTrendingItem;

    function build(options: {
        favorites?: DashboardFavoriteItem[];
        added?: DashboardRecentlyAddedItem[];
        trending?: DashboardTrendingItem[];
    }) {
        const toggleXtreamFavorite = jest.fn().mockResolvedValue(true);
        const addedItems = options.added ?? [];
        TestBed.configureTestingModule({
            providers: [
                ...[
                    MatSnackBar,
                    Router,
                    DialogService,
                    WORKSPACE_SHELL_ACTIONS,
                    RuntimeCapabilitiesService,
                    SettingsStore,
                    DashboardRecommendationsService,
                    DashboardUpcomingService,
                ].map((provide) => ({ provide, useValue: {} })),
                {
                    provide: DashboardTrendingService,
                    useValue: {
                        isAvailable: true,
                        items: signal(options.trending ?? []),
                    },
                },
                {
                    provide: TranslateService,
                    useValue: {
                        onLangChange: new Subject(),
                        onDefaultLangChange: new Subject(),
                        onTranslationChange: new Subject(),
                        instant: (key: string) => key,
                    },
                },
                {
                    provide: DashboardDataService,
                    useValue: {
                        globalFavoriteItems: signal(options.favorites ?? []),
                        globalFavoriteLiveItems: signal([]),
                        globalRecentLiveItems: signal([]),
                        globalRecentItems: signal([]),
                        getGlobalFavoriteLink: () => [],
                        getGlobalFavoriteNavigationState: () => undefined,
                        xtreamPlaylistCount: signal(1),
                        xtreamRecentlyAddedMovies: signal(
                            addedItems.filter((item) => item.type === 'movie')
                        ),
                        xtreamRecentlyAddedSeries: signal(
                            addedItems.filter((item) => item.type === 'series')
                        ),
                        getRecentlyAddedLink: () => [],
                        getRecentlyAddedNavigationState: () => undefined,
                        playlists: signal([]),
                        reloadGlobalRecentItems: jest.fn(),
                        reloadGlobalFavorites: jest.fn(),
                        toggleXtreamFavorite,
                    },
                },
                {
                    provide: DashboardLiveEpgPresenter,
                    useValue: { connect: jest.fn() },
                },
            ],
        });
        const component = TestBed.runInInjectionContext(
            () => new WorkspaceDashboardRailsComponent()
        );
        return { component, toggleXtreamFavorite };
    }

    afterEach(() => TestBed.resetTestingModule());

    it('gives « Favoris » a star on each Xtream film and series, none on a Stalker one', () => {
        const film = favorite(7);
        const stalker = favorite(8, { source: 'stalker' });
        const series = favorite(9, { type: 'series' });
        const { component } = build({ favorites: [film, stalker, series] });

        expect(
            component
                .favoriteMoviesAndSeriesCards()
                .map((card) => card.favorite ?? null)
        ).toEqual([
            { key: 'p1|movie|7', item: film },
            null,
            { key: 'p1|series|9', item: series },
        ]);
    });

    it('gives « Nouveautés » a star on each film and series', () => {
        const film = added(21);
        const series = added(22, { type: 'series' });
        const { component } = build({ added: [film, series] });

        expect(component.xtreamRecentMovieCards()[0].favorite).toEqual({
            key: 'p1|movie|21',
            item: film,
        });
        expect(component.xtreamRecentSeriesCards()[0].favorite).toEqual({
            key: 'p1|series|22',
            item: series,
        });
    });

    it('stars a TMDB card as the library title it opens', () => {
        const { component } = build({ trending: [trending] });

        expect(component.trendingCards()[0].favorite).toEqual({
            key: 'p1|movie|42',
            item: {
                id: 42,
                title: 'FR - Dune (2021)',
                type: 'movie',
                playlist_id: 'p1',
                playlist_name: 'Mock Xtream Portal',
                category_id: 12,
                xtream_id: 42,
                poster_url: 'https://image.tmdb.org/dune.jpg',
                source: 'xtream',
            },
        });
    });

    it('writes a clicked star as the showcase does, and nothing for a card without one', () => {
        const film = favorite(7);
        const { component, toggleXtreamFavorite } = build({
            favorites: [film, favorite(8, { source: 'stalker' })],
        });
        const [starred, plain] = component.favoriteMoviesAndSeriesCards();

        component.onRailFavoriteToggled(plain);
        expect(toggleXtreamFavorite).not.toHaveBeenCalled();

        component.onRailFavoriteToggled(starred);
        expect(toggleXtreamFavorite).toHaveBeenCalledTimes(1);
        expect(toggleXtreamFavorite).toHaveBeenCalledWith(film);
    });
});
