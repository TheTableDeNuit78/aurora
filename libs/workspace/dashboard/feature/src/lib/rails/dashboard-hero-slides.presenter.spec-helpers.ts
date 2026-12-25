/// <reference types="jest" />
// Shared by dashboard-hero-slides.presenter.spec.ts and
// dashboard-hero-slides.presenter.films.spec.ts: the titles, the fake
// services and `create`. The fakes are live bindings, made again before
// each test by `resetHeroSlidesPresenterState` and read at each call, as
// when both specs were one file.
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TranslateService } from '@ngx-translate/core';
import { EMPTY, Subject } from 'rxjs';
import {
    AccountTitleCountriesService,
    isPortalPlaybackWatched,
} from '@iptvnator/portal/shared/util';
import type {
    PlaybackPositionData,
    PortalActivityItem,
    PortalAddedItem,
    PortalFavoriteItem,
    PortalRecentItem,
} from '@iptvnator/shared/interfaces';
import { DashboardDataService } from '@iptvnator/workspace/dashboard/data-access';
import { DashboardHeroTmdbService } from './dashboard-hero-tmdb.service';
import { DashboardHeroSlidesPresenter } from './dashboard-hero-slides.presenter';
import {
    DASHBOARD_HERO_SOURCES,
    type DashboardHeroSourcesOverride,
} from './dashboard-hero-sources';
import {
    DASHBOARD_HERO_DECODE_FIRST,
    DASHBOARD_HERO_IMAGE_DECODER,
    DASHBOARD_HERO_SCREEN_PIXELS,
} from './dashboard-hero-image-decoder';
import { DashboardHeroDraw } from './dashboard-hero-draw';

export const series: PortalRecentItem = {
    id: 1,
    title: 'Synthetic Series Beta',
    type: 'movie',
    watch_kind: 'series',
    source: 'stalker',
    playlist_id: 'p1',
    playlist_name: 'Synthetic portal',
    category_id: '1',
    xtream_id: 11,
    poster_url: 'https://images.example.test/pharma-poster.jpg',
    // A wide image: the showcase leaves out a title with none (22:12).
    backdrop_url: 'https://images.example.test/pharma-wide.jpg',
    viewed_at: '2026-09-02',
};
export const watchedMovie: PortalRecentItem = {
    ...series,
    id: 2,
    title: 'Finished Film',
    watch_kind: 'movie',
    xtream_id: 12,
    viewed_at: '2026-09-01',
};
export const channel: PortalFavoriteItem = {
    id: 3,
    title: 'Synthetic Sports',
    type: 'live',
    source: 'xtream',
    playlist_id: 'p2',
    category_id: '5',
    xtream_id: 33,
    poster_url: 'https://images.example.test/match-logo.png',
    added_at: '2026-08-01',
};
export const favoriteFilm: PortalFavoriteItem = {
    id: 4,
    title: 'Synthetic Film Gamma',
    type: 'series',
    source: 'xtream',
    playlist_id: 'p2',
    playlist_name: 'http://user:secret@4kgood.org:8080',
    category_id: '9',
    xtream_id: 44,
    release_year: 2023,
    backdrop_url: 'https://images.example.test/gamma-wide.jpg',
    added_at: '2026-08-02',
};
export const import1: PortalAddedItem = {
    id: 5,
    title: 'Parallel Stories',
    type: 'movie',
    source: 'xtream',
    playlist_id: 'p3',
    category_id: '2',
    xtream_id: 55,
    backdrop_url: 'https://images.example.test/parallel-wide.jpg',
    added_at: '2026-09-03',
};

export const film = (id: number, title = `Film ${id}`): PortalAddedItem => ({
    ...import1,
    id,
    xtream_id: id * 10,
    title,
});
export const show = (id: number, title = `Show ${id}`): PortalAddedItem => ({
    ...film(id, title),
    type: 'series',
});

export let recentItems: ReturnType<typeof signal<PortalRecentItem[]>>;
export let favorites: ReturnType<typeof signal<PortalFavoriteItem[]>>;
export let addedItems: ReturnType<typeof signal<PortalAddedItem[]>>;
export let drawOrder: jest.Mock;
export let remember: jest.Mock;
export let tmdbEnabled: ReturnType<typeof signal<boolean>>;
export let tmdbLanguage: ReturnType<typeof signal<string>>;
export let getExtras: jest.Mock;
export let decodeImage: jest.Mock;
export let recentLoading: ReturnType<typeof signal<boolean>>;
export let favoritesLoading: ReturnType<typeof signal<boolean>>;
export let addedLoading: ReturnType<typeof signal<boolean>>;
export let positionsSettled: ReturnType<typeof signal<boolean>>;
export let starredIds: ReturnType<typeof signal<(string | number)[]>>;
export let toggleXtreamFavorite: jest.Mock;
/** D798: the keys a closing country tells apart; null, as written. */
export let apartKeys: ReadonlySet<string> | null;
/** D798: the calls to the countries' index (its 4th argument: asked yet). */
export let apart: jest.Mock;
/** The home page's own rows read (3R-DEMARRAGE-PAYS-APRES-ACCUEIL-F1). */
export let dashboardReady: ReturnType<typeof signal<boolean>>;
const positions = new Map<string | number, PlaybackPositionData>([
    [
        1,
        {
            contentXtreamId: 111,
            contentType: 'episode',
            seriesXtreamId: 11,
            seasonNumber: 1,
            episodeNumber: 3,
            positionSeconds: 600,
            durationSeconds: 1800,
        },
    ],
    [
        2,
        {
            contentXtreamId: 12,
            contentType: 'vod',
            positionSeconds: 5900,
            durationSeconds: 6000,
        },
    ],
]);

/** A test's own closing-country keys (an import cannot be assigned). */
export function setApartKeys(keys: ReadonlySet<string> | null): void {
    apartKeys = keys;
}

/** A test's own image decoder (an import cannot be assigned). */
export function setDecodeImage(decoder: jest.Mock): void {
    decodeImage = decoder;
}

/** Every fake made again: each spec's `beforeEach`. */
export function resetHeroSlidesPresenterState(): void {
    recentItems = signal([series, watchedMovie]);
    favorites = signal([channel, favoriteFilm]);
    addedItems = signal([import1]);
    // The launch's draw is tested on its own: here it keeps the order.
    drawOrder = jest.fn((items: PortalAddedItem[]) => [...items]);
    remember = jest.fn();
    tmdbEnabled = signal(false);
    tmdbLanguage = signal('en-US');
    getExtras = jest.fn().mockResolvedValue(null);
    // Never decoded unless a test says so
    decodeImage = jest.fn(() => new Promise<void>(() => undefined));
    recentLoading = signal(false);
    favoritesLoading = signal(false);
    addedLoading = signal(false);
    positionsSettled = signal(true);
    starredIds = signal([]);
    toggleXtreamFavorite = jest.fn().mockResolvedValue(true);
    apartKeys = null;
    apart = jest.fn(() => apartKeys);
    dashboardReady = signal(true);
}

export function create(
    screenPixels = 1024,
    ownSources?: DashboardHeroSourcesOverride,
    decodeFirst = false
): DashboardHeroSlidesPresenter {
    TestBed.configureTestingModule({
        providers: [
            DashboardHeroSlidesPresenter,
            { provide: DASHBOARD_HERO_DECODE_FIRST, useValue: decodeFirst },
            ...(ownSources
                ? [
                      {
                          provide: DASHBOARD_HERO_SOURCES,
                          useValue: ownSources,
                      },
                  ]
                : []),
            {
                provide: DASHBOARD_HERO_SCREEN_PIXELS,
                useValue: screenPixels,
            },
            {
                provide: DashboardDataService,
                useValue: {
                    globalRecentLoading: () => recentLoading(),
                    globalFavoritesLoading: () => favoritesLoading(),
                    xtreamRecentlyAddedLoading: () => addedLoading(),
                    globalRecentItems: recentItems,
                    globalRecentVodItems: () =>
                        recentItems().filter((i) => i.type !== 'live'),
                    continueWatchingSettled: () => positionsSettled(),
                    continueWatchingItems: () =>
                        positionsSettled()
                            ? recentItems().filter(
                                  (i) =>
                                      i.type !== 'live' &&
                                      !isPortalPlaybackWatched(
                                          positions.get(i.id) ?? null
                                      )
                              )
                            : [],
                    globalFavoriteItems: favorites,
                    xtreamRecentlyAddedMovies: () =>
                        addedItems().filter((i) => i.type === 'movie'),
                    xtreamRecentlyAddedSeries: () =>
                        addedItems().filter((i) => i.type === 'series'),
                    getPlaybackPositionForItem: (item: PortalActivityItem) =>
                        positions.get(item.id) ?? null,
                    getRecentItemLink: (item: PortalActivityItem) => [
                        '/recent',
                        String(item.id),
                    ],
                    getRecentItemNavigationState: () => ({ resume: true }),
                    getRecentItemDetailNavigationState: () => ({
                        resume: false,
                    }),
                    getRecentItemResumeNavigation: (
                        item: PortalActivityItem
                    ) => (item.id === 1 ? { link: [], state: {} } : null),
                    getGlobalFavoriteLink: (item: PortalActivityItem) => [
                        '/favorite',
                        String(item.id),
                    ],
                    getGlobalFavoriteNavigationState: () => ({ fav: true }),
                    getRecentlyAddedLink: (item: PortalActivityItem) => [
                        '/added',
                        String(item.id),
                    ],
                    getRecentlyAddedNavigationState: () => ({
                        added: true,
                    }),
                    isXtreamFavorite: (item: PortalActivityItem) =>
                        starredIds().includes(item.id),
                    toggleXtreamFavorite,
                    playlists: () => [
                        { _id: 'p2', serverUrl: 'http://x', importDate: 1 },
                        { _id: 'p3', serverUrl: 'http://x', importDate: 1 },
                    ],
                    dashboardReady: () => dashboardReady(),
                },
            },
            {
                provide: AccountTitleCountriesService,
                useValue: {
                    apart: (...args: unknown[]) => apart(...args),
                },
            },
            {
                provide: DashboardHeroDraw,
                useValue: { order: drawOrder, remember },
            },
            {
                provide: DashboardHeroTmdbService,
                useValue: {
                    isEnabled: () => tmdbEnabled(),
                    keyFor: (item: PortalActivityItem) =>
                        `${tmdbLanguage()}//${item.title}`,
                    getExtras,
                },
            },
            {
                provide: DASHBOARD_HERO_IMAGE_DECODER,
                useValue: (url: string) => decodeImage(url),
            },
            {
                provide: TranslateService,
                useValue: {
                    currentLang: 'fr',
                    onLangChange: new Subject(),
                    onDefaultLangChange: EMPTY,
                    onTranslationChange: EMPTY,
                    instant: (key: string, params?: object) =>
                        params ? `${key} ${JSON.stringify(params)}` : key,
                },
            },
        ],
    });
    return TestBed.inject(DashboardHeroSlidesPresenter);
}

export function slideOfKind(
    presenter: DashboardHeroSlidesPresenter,
    kind: string
) {
    const slide = presenter.slides().find((s) => s.kind === kind);
    if (!slide) throw new Error(`no ${kind} slide`);
    return slide;
}

/** The resume slide of the series every image test is about. */
export function beta(presenter: DashboardHeroSlidesPresenter) {
    const slide = presenter
        .slides()
        .find((s) => s.title === 'Synthetic Series Beta');
    if (!slide) throw new Error('no Synthetic Series Beta slide');
    return slide;
}
