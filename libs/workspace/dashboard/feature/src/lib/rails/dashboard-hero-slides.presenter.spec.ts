import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TranslateService } from '@ngx-translate/core';
import { EMPTY, Subject } from 'rxjs';
import {
    AccountTitleCountriesService,
    isPortalPlaybackWatched,
} from '@iptvnator/portal/shared/util';
import {
    titlesToldApartByCountry,
    type PlaybackPositionData,
    type PortalActivityItem,
    type PortalAddedItem,
    type PortalFavoriteItem,
    type PortalRecentItem,
} from '@iptvnator/shared/interfaces';
import { DashboardDataService } from '@iptvnator/workspace/dashboard/data-access';
import {
    HIDDEN_TITLES_STORAGE_KEY,
    XtreamHiddenTitlesService,
} from '@iptvnator/portal/xtream/data-access';
import {
    DashboardHeroTmdbService,
    type DashboardHeroTmdbExtras,
} from './dashboard-hero-tmdb.service';
import { DashboardHeroSlidesPresenter } from './dashboard-hero-slides.presenter';
import {
    dashboardHeroItemKey,
    type DashboardHeroSource,
} from './dashboard-hero-slides.utils';
import {
    DASHBOARD_HERO_SOURCES,
    DashboardHeroShownTitles,
    type DashboardHeroSourcesOverride,
} from './dashboard-hero-sources';
import {
    DASHBOARD_HERO_DECODE_FIRST,
    DASHBOARD_HERO_IMAGE_DECODER,
    DASHBOARD_HERO_SCREEN_PIXELS,
} from './dashboard-hero-image-decoder';
import { DashboardHeroDraw } from './dashboard-hero-draw';

const series: PortalRecentItem = {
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
const watchedMovie: PortalRecentItem = {
    ...series,
    id: 2,
    title: 'Finished Film',
    watch_kind: 'movie',
    xtream_id: 12,
    viewed_at: '2026-09-01',
};
const channel: PortalFavoriteItem = {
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
const favoriteFilm: PortalFavoriteItem = {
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
const import1: PortalAddedItem = {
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

const film = (id: number, title = `Film ${id}`): PortalAddedItem => ({
    ...import1,
    id,
    xtream_id: id * 10,
    title,
});
const show = (id: number, title = `Show ${id}`): PortalAddedItem => ({
    ...film(id, title),
    type: 'series',
});

describe('DashboardHeroSlidesPresenter', () => {
    let recentItems: ReturnType<typeof signal<PortalRecentItem[]>>;
    let favorites: ReturnType<typeof signal<PortalFavoriteItem[]>>;
    let addedItems: ReturnType<typeof signal<PortalAddedItem[]>>;
    let drawOrder: jest.Mock;
    let remember: jest.Mock;
    let tmdbEnabled: ReturnType<typeof signal<boolean>>;
    let tmdbLanguage: ReturnType<typeof signal<string>>;
    let getExtras: jest.Mock;
    let decodeImage: jest.Mock;
    let recentLoading: ReturnType<typeof signal<boolean>>;
    let favoritesLoading: ReturnType<typeof signal<boolean>>;
    let addedLoading: ReturnType<typeof signal<boolean>>;
    let positionsSettled: ReturnType<typeof signal<boolean>>;
    let starredIds: ReturnType<typeof signal<(string | number)[]>>;
    let toggleXtreamFavorite: jest.Mock;
    /** D798: the keys a closing country tells apart; null, as written. */
    let apartKeys: ReadonlySet<string> | null;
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

    function create(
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
                        getPlaybackPositionForItem: (
                            item: PortalActivityItem
                        ) => positions.get(item.id) ?? null,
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
                    },
                },
                {
                    provide: AccountTitleCountriesService,
                    useValue: { apart: () => apartKeys },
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

    function slideOfKind(
        presenter: DashboardHeroSlidesPresenter,
        kind: string
    ) {
        const slide = presenter.slides().find((s) => s.kind === kind);
        if (!slide) throw new Error(`no ${kind} slide`);
        return slide;
    }

    /** The resume slide of the series every image test is about. */
    function beta(presenter: DashboardHeroSlidesPresenter) {
        const slide = presenter
            .slides()
            .find((s) => s.title === 'Synthetic Series Beta');
        if (!slide) throw new Error('no Synthetic Series Beta slide');
        return slide;
    }

    beforeEach(() => {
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
    });

    afterEach(() => {
        jest.useRealTimers();
    });

    it('leaves unavailable saved films in the collection rather than promoting them to a playable hero', () => {
        favorites.set([{ ...favoriteFilm, catalogStatus: 'missing' }]);
        expect(
            create()
                .slides()
                .some((slide) => slide.kind === 'favorite')
        ).toBe(false);
    });

    it.each([false, true])(
        'excludes unavailable history from resume and fallback hero inputs (watched: %s)',
        (watched) => {
            recentItems.set([
                {
                    ...(watched ? watchedMovie : series),
                    source: 'xtream',
                    catalogStatus: 'missing',
                },
            ]);
            favorites.set([]);
            addedItems.set([]);
            tmdbEnabled.set(true);
            const presenter = create();
            TestBed.tick();
            expect(presenter.slides()).toEqual([]);
            expect(getExtras).not.toHaveBeenCalled();
        }
    );

    // Hugo, 17 Nov 2026 at 20:22: « dans la vitrine que des films et serie
    // pas de direct , faire comme l'ancien projet ».
    it('never features a channel, whichever list it comes from', () => {
        recentItems.set([{ ...series, id: 30, type: 'live' }, series]);
        favorites.set([channel, favoriteFilm]);
        addedItems.set([{ ...import1, id: 31, type: 'live' }, import1]);
        const slides = create().slides();

        expect(slides.length).toBeGreaterThan(0);
        expect(slides.some((slide) => slide.contentType === 'live')).toBe(
            false
        );
        expect(slides.some((slide) => slide.title === 'Synthetic Sports')).toBe(
            false
        );
    });

    // C77 A (Hugo, 19 Nov 2026 at 14:29): a title hidden from Films or
    // Series is never featured, even as one to resume or a favourite.
    it('never features a title hidden from Films or Series, and shows it again once unhidden', () => {
        localStorage.removeItem(HIDDEN_TITLES_STORAGE_KEY);
        try {
            const presenter = create();
            const hidden = TestBed.inject(XtreamHiddenTitlesService);
            const titles = () => presenter.slides().map((s) => s.title);
            expect(titles()).toEqual(
                expect.arrayContaining([series.title, favoriteFilm.title])
            );

            hidden.hide('vod', series.title);
            hidden.hide('series', favoriteFilm.title);
            expect(titles()).not.toContain(series.title);
            expect(titles()).not.toContain(favoriteFilm.title);
            expect(titles()).toContain(import1.title);

            hidden.unhideAll('vod');
            hidden.unhideAll('series');
            expect(titles()).toEqual(
                expect.arrayContaining([series.title, favoriteFilm.title])
            );
        } finally {
            localStorage.removeItem(HIDDEN_TITLES_STORAGE_KEY);
        }
    });

    it('leads with the newest additions, then fills with titles to resume and favourites', () => {
        const slides = create().slides();

        expect(slides.map((slide) => [slide.kind, slide.title])).toEqual([
            ['added', 'Parallel Stories'],
            ['continue', 'Synthetic Series Beta'],
            ['favorite', 'Synthetic Film Gamma'],
        ]);
        // A (nearly) finished film is not something to continue.
        expect(slides.some((slide) => slide.title === 'Finished Film')).toBe(
            false
        );
    });

    // Hugo, 17 Nov 2026 at 20:33: « dans la vitrine 3 films 2 series tout le
    // temps »; the old showcase's film, series, film, series, film.
    it('shows three films and two series, film first, every time', () => {
        recentItems.set([]);
        favorites.set([]);
        addedItems.set([
            film(1),
            film(2),
            film(3),
            film(4),
            show(5),
            show(6),
            show(7),
        ]);
        const slides = create().slides();

        expect(slides.map((slide) => slide.title)).toEqual([
            'Film 1',
            'Show 5',
            'Film 2',
            'Show 6',
            'Film 3',
        ]);
    });

    // Hugo, 17 Nov 2026 at 20:30: « de meilleurs images en bonnes qualites ».
    it('asks TMDB for a sharp poster instead of its small rendition', () => {
        recentItems.set([]);
        favorites.set([]);
        addedItems.set([
            {
                ...film(1),
                poster_url: 'https://image.tmdb.org/t/p/w154/poster.jpg',
            },
        ]);

        expect(create().slides()[0]?.posterUrl).toBe(
            'https://image.tmdb.org/t/p/w500/poster.jpg'
        );
    });

    it('lets the other kind fill the places one kind leaves', () => {
        recentItems.set([]);
        favorites.set([]);
        addedItems.set([film(1), film(2), film(3), film(4), show(5)]);

        expect(
            create()
                .slides()
                .map((slide) => slide.title)
        ).toEqual(['Film 1', 'Show 5', 'Film 2', 'Film 3', 'Film 4']);
    });

    it('draws among the newest films and series, and remembers what it shows', () => {
        recentItems.set([]);
        favorites.set([]);
        addedItems.set([film(1), show(2)]);
        drawOrder.mockImplementation((items: PortalAddedItem[]) =>
            [...items].reverse()
        );
        const presenter = create();
        TestBed.tick();

        expect(drawOrder).toHaveBeenCalledWith([film(1), show(2)]);
        expect(presenter.slides().map((slide) => slide.title)).toEqual([
            'Film 1',
            'Show 2',
        ]);
        expect(remember).toHaveBeenLastCalledWith([
            dashboardHeroItemKey(film(1)),
            dashboardHeroItemKey(show(2)),
        ]);
    });

    it('drops a season marker from a series title and leaves movies alone', () => {
        recentItems.set([
            { ...series, title: 'Synthetic Series Beta (1 сезон)' },
        ]);
        favorites.set([
            { ...favoriteFilm, id: 9, type: 'movie', title: 'Film Season 2' },
        ]);
        addedItems.set([]);
        const presenter = create();
        const titles = presenter.slides().map((slide) => slide.title);
        expect(titles).toContain('Synthetic Series Beta');
        expect(titles).not.toContain('Synthetic Series Beta (1 сезон)');
        expect(titles).toContain('Film Season 2');
    });

    it('keeps the season marker of a series that no episode badge describes', () => {
        // A favorite with no playback row: the marker is the only thing
        // telling two per-season catalog entries of the show apart.
        recentItems.set([]);
        favorites.set([
            { ...favoriteFilm, title: 'Synthetic Film Gamma (2 сезон)' },
        ]);
        addedItems.set([]);
        const [slide] = create().slides();

        expect(slide.episodeBadge).toBeNull();
        expect(slide.title).toBe('Synthetic Film Gamma (2 сезон)');
    });

    it('writes a film as the old Aurora did: no language head, a framed label', () => {
        // Hugo's capture 125142.png: "Trance" under a framed "FR".
        recentItems.set([]);
        favorites.set([
            {
                ...favoriteFilm,
                title: 'FR - Synthetic Film Delta (2008) [4K]',
                release_year: undefined,
            },
        ]);
        addedItems.set([]);
        const [slide] = create().slides();

        // The closing year the name gave up stays on screen as the year chip.
        expect(slide).toMatchObject({
            title: 'Synthetic Film Delta',
            language: 'FR',
            year: 2008,
        });
    });

    // D798 (21 Nov 2026): the old showcase wrote its name with its account's
    // index (`BandeauVitrine.tsx:70-71`) — a closing country stays only where
    // it tells two titles apart, in full, as on the title's card.
    it.each([
        [titlesToldApartByCountry(['FR - Ghosts (US)', 'FR - Ghosts (GB)'])],
        [new Set<string>()],
        [null],
    ])(
        'keeps a closing country only where the account needs it (%p)',
        (keys) => {
            recentItems.set([]);
            favorites.set([{ ...favoriteFilm, title: 'FR - Ghosts (US)' }]);
            addedItems.set([]);
            apartKeys = keys;
            const [slide] = create().slides();

            expect(slide).toMatchObject({
                title: keys?.size ? 'Ghosts (États-Unis)' : 'Ghosts',
                language: 'FR',
            });
        }
    );

    it('resumes an unfinished series and offers a detail-only way in', () => {
        const resume = slideOfKind(create(), 'continue');

        expect(resume).toMatchObject({
            typeLabelKey: 'WORKSPACE.DASHBOARD.TYPE_SERIES',
            reasonLabelKey: 'WORKSPACE.DASHBOARD.CONTINUE_WATCHING',
            episodeBadge:
                'WORKSPACE.DASHBOARD.SEASON_EPISODE_BADGE {"season":1,"episode":3}',
            source: 'Synthetic portal',
            progress: 33,
            // Its own wide image: a title without one never gets a place.
            backdropSource: 'backdrop',
            primaryAction: {
                labelKey: 'WORKSPACE.DASHBOARD.HERO_CONTINUE',
                link: ['/recent', '1'],
                state: { resume: true },
                remainingLabel: {
                    key: 'WORKSPACE.DASHBOARD.REMAINING_MINUTES',
                    params: { minutes: 20 },
                },
            },
            secondaryAction: {
                labelKey: 'WORKSPACE.DASHBOARD.HERO_DETAILS',
                state: { resume: false },
            },
        });
    });

    // Hugo's choice C51 A (17 Nov 2026, 17:40): the old showcase's buttons.
    it('opens a series on its episodes and plays a film, with a safe source label', () => {
        const presenter = create();
        const favorite = slideOfKind(presenter, 'favorite');

        // The stored name is a URL with credentials: only its host shows.
        expect(favorite.source).toBe('4kgood.org:8080');
        expect(favorite).toMatchObject({
            year: 2023,
            primaryAction: {
                labelKey: 'WORKSPACE.DASHBOARD.HERO_EPISODES',
                link: ['/favorite', '4'],
                state: { fav: true },
            },
            secondaryAction: null,
        });
        expect(favorite.primaryAction.state).not.toHaveProperty(
            'playOnArrival'
        );
        // "Lire" opens the film's detail page asking it to play on arrival.
        expect(slideOfKind(presenter, 'added')).toMatchObject({
            backdropSource: 'backdrop',
            primaryAction: {
                labelKey: 'WORKSPACE.DASHBOARD.HERO_PLAY_TITLE',
                icon: 'play_arrow',
                link: ['/added', '5'],
                state: { added: true, playOnArrival: true },
            },
        });
    });

    it('keeps "Details" for a film a Stalker or M3U page cannot play on arrival', () => {
        recentItems.set([]);
        favorites.set([{ ...favoriteFilm, type: 'movie', source: 'stalker' }]);
        addedItems.set([]);
        const [slide] = create().slides();

        expect(slide.primaryAction).toMatchObject({
            labelKey: 'WORKSPACE.DASHBOARD.HERO_DETAILS',
            state: { fav: true },
        });
        expect(slide.primaryAction.state).not.toHaveProperty('playOnArrival');
    });

    // The old showcase's plate (`.heroLigneHaut`, BandeauVitrine.tsx:805-813)
    it('marks a title the catalog added this week, and only those', () => {
        const day = 24 * 60 * 60 * 1000;
        recentItems.set([]);
        favorites.set([
            {
                ...favoriteFilm,
                added_at: new Date(Date.now() - day).toISOString(),
            },
        ]);
        addedItems.set([
            {
                ...import1,
                added_at: new Date(Date.now() - 2 * day).toISOString(),
            },
            {
                ...import1,
                id: 6,
                xtream_id: 66,
                title: 'Older Import',
                added_at: new Date(Date.now() - 8 * day).toISOString(),
            },
        ]);
        const slides = create().slides();
        const byTitle = (title: string) =>
            slides.find((slide) => slide.title === title);

        expect(byTitle('Parallel Stories')?.newThisWeek).toBe(true);
        expect(byTitle('Older Import')?.newThisWeek).toBe(false);
        // A favorite's date is when it was starred, not when it came out.
        expect(byTitle('Synthetic Film Gamma')?.newThisWeek).toBe(false);
    });

    it('writes the qualities in the name and a film running time, as "4K · 1 h 52"', async () => {
        tmdbEnabled.set(true);
        recentItems.set([]);
        favorites.set([]);
        addedItems.set([
            { ...import1, title: 'FR - Dune (2021) [4K] MULTI' },
            {
                ...import1,
                id: 7,
                xtream_id: 77,
                title: 'Short Film',
            },
            { ...import1, id: 8, xtream_id: 88, title: 'Plain Film' },
        ]);
        getExtras.mockImplementation((item: PortalActivityItem) =>
            Promise.resolve({
                backdropUrl: null,
                rating: '8.1',
                genres: ['Science-Fiction'],
                overview: null,
                year: 2021,
                runtimeMinutes:
                    item.title === 'Short Film'
                        ? 48
                        : item.title === 'Plain Film'
                          ? null
                          : 112,
            })
        );
        const presenter = create();
        TestBed.tick();
        await Promise.resolve();
        const [dune, short, plain] = presenter.slides();

        expect(dune).toMatchObject({
            title: 'Dune',
            language: 'FR',
            technical:
                '4K · VF · WORKSPACE.DASHBOARD.HERO_RUNTIME {"hours":1,"minutes":"52"}',
        });
        expect(short.technical).toBe(
            'PORTALS.DETAIL.DURATION_MINUTES {"minutes":48}'
        );
        expect(plain.technical).toBeNull();
    });

    it('offers the star on Xtream titles only, lit when the title is a favorite', () => {
        starredIds.set([5]);
        const presenter = create();
        const byKind = (kind: string) =>
            presenter.slides().find((slide) => slide.kind === kind);

        expect(byKind('favorite')?.favorite).toEqual({ active: true });
        expect(byKind('added')?.favorite).toEqual({ active: true });
        // "Reprendre" keeps its buttons (C51 A).
        expect(byKind('continue')?.favorite).toBeNull();

        // Unstarred elsewhere (a detail page): the star follows.
        starredIds.set([]);
        expect(byKind('added')?.favorite).toEqual({ active: false });
    });

    it('stars the slide’s own title, and nothing for a slide gone', async () => {
        const presenter = create();
        const added = presenter
            .slides()
            .find((slide) => slide.kind === 'added');

        await expect(presenter.toggleFavorite(added!.id)).resolves.toBe(true);
        expect(toggleXtreamFavorite).toHaveBeenCalledWith(import1);
        expect(presenter.toggleFavorite('added:gone')).toBeNull();
        expect(toggleXtreamFavorite).toHaveBeenCalledTimes(1);
    });

    it('patches TMDB extras in, and drops them when TMDB is switched off', async () => {
        tmdbEnabled.set(true);
        // No wide image of its own: TMDB's is the only one it can have.
        recentItems.set([{ ...series, backdrop_url: undefined }, watchedMovie]);
        const extras: DashboardHeroTmdbExtras = {
            backdropUrl: 'https://tmdb/pharma-wide.jpg',
            rating: '7.5',
            genres: ['Drama'],
            overview: 'A pharmacist enters big business.',
            year: 2024,
        };
        getExtras.mockImplementation((item: PortalActivityItem) =>
            Promise.resolve(
                item.title === 'Synthetic Series Beta' ? extras : null
            )
        );
        const presenter = create();
        TestBed.tick();
        await Promise.resolve();

        expect(getExtras).toHaveBeenCalledTimes(3);
        expect(beta(presenter)).toMatchObject({
            backdropUrl: 'https://tmdb/pharma-wide.jpg',
            backdropSource: 'backdrop',
            rating: '7.5',
            genres: ['Drama'],
            description: 'A pharmacist enters big business.',
            year: 2024,
        });

        // TMDB off: no wide image left, so the series leaves the showcase
        // rather than standing its poster upright; the others stay.
        tmdbEnabled.set(false);
        expect(presenter.slides().map((slide) => slide.title)).toEqual([
            'Parallel Stories',
            'Synthetic Film Gamma',
        ]);
        expect(presenter.slides().every((slide) => slide.rating === null)).toBe(
            true
        );
    });

    // Hugo's order of images, 17 Nov 2026 (point 18)
    it("shows TMDB's best wide image with no text first, once it is decoded", async () => {
        tmdbEnabled.set(true);
        recentItems.set([
            { ...series, backdrop_url: 'https://provider/titled-wide.jpg' },
            watchedMovie,
        ]);
        let decoded!: () => void;
        decodeImage.mockImplementation(
            () => new Promise<void>((resolve) => (decoded = resolve))
        );
        getExtras.mockImplementation((item: PortalActivityItem) =>
            Promise.resolve(
                item.title === 'Synthetic Series Beta'
                    ? {
                          backdropUrl: 'https://tmdb/titled.jpg',
                          textlessBackdropUrl: 'https://tmdb/plain.jpg',
                          rating: null,
                          genres: [],
                          overview: null,
                          year: null,
                      }
                    : null
            )
        );
        const presenter = create();
        TestBed.tick();
        await Promise.resolve();

        // Not decoded yet: the shown wide image stays, no blank in between
        expect(decodeImage).toHaveBeenCalledWith('https://tmdb/plain.jpg');
        expect(beta(presenter)).toMatchObject({
            backdropUrl: 'https://provider/titled-wide.jpg',
            backdropSource: 'backdrop',
        });

        decoded();
        await Promise.resolve();
        expect(beta(presenter)).toMatchObject({
            backdropUrl: 'https://tmdb/plain.jpg',
            backdropSource: 'backdrop',
        });

        // Each failure falls to the next: a wide image with text (the
        // provider's, then TMDB's); with none left, the title leaves the
        // showcase — never its poster standing upright (22:12).
        presenter.markImageFailed('https://tmdb/plain.jpg');
        expect(beta(presenter).backdropUrl).toBe(
            'https://provider/titled-wide.jpg'
        );
        presenter.markImageFailed('https://provider/titled-wide.jpg');
        expect(beta(presenter).backdropUrl).toBe('https://tmdb/titled.jpg');
        presenter.markImageFailed('https://tmdb/titled.jpg');
        expect(
            presenter
                .slides()
                .some((slide) => slide.title === 'Synthetic Series Beta')
        ).toBe(false);
    });

    it('never switches to a wide image with no text that fails to load', async () => {
        tmdbEnabled.set(true);
        recentItems.set([{ ...series, backdrop_url: undefined }, watchedMovie]);
        decodeImage.mockRejectedValue(new Error('404'));
        getExtras.mockImplementation((item: PortalActivityItem) =>
            Promise.resolve(
                item.title === 'Synthetic Series Beta'
                    ? {
                          backdropUrl: null,
                          textlessBackdropUrl: 'https://tmdb/missing.jpg',
                          rating: null,
                          genres: [],
                          overview: null,
                          year: null,
                      }
                    : null
            )
        );
        const presenter = create();
        TestBed.tick();
        await Promise.resolve();
        await Promise.resolve();

        // Its only wide image failed: the series is left out, its poster
        // never stands in.
        expect(decodeImage).toHaveBeenCalledTimes(1);
        expect(
            presenter
                .slides()
                .some((slide) => slide.title === 'Synthetic Series Beta')
        ).toBe(false);
    });

    it('loads the extras again when the TMDB language changes', async () => {
        tmdbEnabled.set(true);
        getExtras.mockImplementation((item: PortalActivityItem) =>
            Promise.resolve(
                item.title === 'Synthetic Series Beta'
                    ? {
                          backdropUrl: null,
                          rating: '7.5',
                          genres: [
                              tmdbLanguage() === 'en-US' ? 'Drama' : 'Драма',
                          ],
                          overview: `plot in ${tmdbLanguage()}`,
                          year: 2024,
                      }
                    : null
            )
        );
        const presenter = create();
        TestBed.tick();
        await Promise.resolve();
        expect(beta(presenter).description).toBe('plot in en-US');

        tmdbLanguage.set('ru-RU');
        TestBed.tick();
        await Promise.resolve();

        expect(getExtras).toHaveBeenCalledTimes(6);
        expect(beta(presenter)).toMatchObject({
            description: 'plot in ru-RU',
            genres: ['Драма'],
        });
    });

    it('opens a finished fallback title on its details, never "Continue"', () => {
        recentItems.set([watchedMovie]);
        favorites.set([]);
        addedItems.set([]);
        const [fallback] = create().slides();

        expect(fallback).toMatchObject({
            kind: 'recent',
            primaryAction: {
                labelKey: 'WORKSPACE.DASHBOARD.HERO_DETAILS',
                state: { resume: false },
            },
            secondaryAction: null,
        });
    });

    it('leaves a title out when its wide image fails to load, never a blank stage', () => {
        const presenter = create();
        presenter.markImageFailed(
            'https://images.example.test/pharma-poster.jpg'
        );
        // The poster failing changes nothing: the wide image is on screen.
        expect(beta(presenter).backdropSource).toBe('backdrop');

        presenter.markImageFailed(
            'https://images.example.test/pharma-wide.jpg'
        );
        expect(
            presenter
                .slides()
                .some((slide) => slide.title === 'Synthetic Series Beta')
        ).toBe(false);
        expect(
            presenter
                .slides()
                .every((slide) => slide.backdropSource === 'backdrop')
        ).toBe(true);
    });

    // TMDB off and a provider that lists posters only (Hugo's catalogue):
    // the showcase stays, rather than vanish from the Home screen.
    it('keeps the posters when no title has a wide image at all, then the generated stage when one fails', () => {
        recentItems.set([{ ...series, backdrop_url: undefined }]);
        favorites.set([{ ...favoriteFilm, backdrop_url: undefined }]);
        addedItems.set([]);
        const presenter = create();

        expect(
            presenter
                .slides()
                .map((slide) => [slide.title, slide.backdropSource])
        ).toEqual([
            ['Synthetic Series Beta', 'poster'],
            ['Synthetic Film Gamma', 'fallback'],
        ]);

        presenter.markImageFailed(
            'https://images.example.test/pharma-poster.jpg'
        );
        expect(beta(presenter)).toMatchObject({
            backdropUrl: undefined,
            backdropSource: 'fallback',
        });
    });

    it('drops the posters as soon as one title has a wide image', () => {
        recentItems.set([{ ...series, backdrop_url: undefined }]);
        favorites.set([favoriteFilm]);
        addedItems.set([]);
        const presenter = create();

        expect(
            presenter
                .slides()
                .map((slide) => [slide.title, slide.backdropSource])
        ).toEqual([['Synthetic Film Gamma', 'backdrop']]);
    });

    // Hugo, 17 Nov 2026 at 22:12: « il y a certaines affiches où ils sont en
    // vertical. Et du coup, ils prennent pas toute la vitrine ».
    it('leaves out a title TMDB gives no wide image, and the next of its kind takes its place', async () => {
        tmdbEnabled.set(true);
        recentItems.set([]);
        favorites.set([]);
        const noWide = { ...film(1, 'No Wide'), backdrop_url: undefined };
        addedItems.set([noWide, film(2), film(3), film(4), film(5), film(6)]);
        let answer!: (extras: DashboardHeroTmdbExtras | null) => void;
        getExtras.mockImplementation((item: PortalActivityItem) =>
            item.title === 'No Wide'
                ? new Promise((resolve) => (answer = resolve))
                : Promise.resolve(null)
        );
        const presenter = create();
        TestBed.tick();
        await Promise.resolve();

        // Waiting for TMDB: not on screen, its poster never shown meanwhile.
        expect(presenter.slides().map((slide) => slide.title)).toEqual([
            'Film 2',
            'Film 3',
            'Film 4',
            'Film 5',
        ]);

        answer(null);
        await Promise.resolve();
        TestBed.tick();

        // No wide image: the next film takes the fifth place.
        expect(presenter.slides().map((slide) => slide.title)).toEqual([
            'Film 2',
            'Film 3',
            'Film 4',
            'Film 5',
            'Film 6',
        ]);
        expect(
            presenter
                .slides()
                .every((slide) => slide.backdropSource === 'backdrop')
        ).toBe(true);
        // Only what was shown is remembered for the next launch.
        expect(remember).not.toHaveBeenCalledWith(
            expect.arrayContaining([dashboardHeroItemKey(noWide)])
        );
    });

    it('keeps the skeleton until TMDB says which title has a wide image, then shows it', async () => {
        tmdbEnabled.set(true);
        recentItems.set([]);
        favorites.set([]);
        addedItems.set([{ ...film(1, 'Only'), backdrop_url: undefined }]);
        let answer!: (extras: DashboardHeroTmdbExtras | null) => void;
        getExtras.mockImplementation(
            () => new Promise((resolve) => (answer = resolve))
        );
        const presenter = create();
        TestBed.tick();

        expect(presenter.slides()).toEqual([]);
        expect(presenter.loading()).toBe(true);

        answer({
            backdropUrl: 'https://image.tmdb.org/t/p/w1280/only.jpg',
            rating: null,
            genres: [],
            overview: null,
            year: null,
        });
        await Promise.resolve();

        expect(presenter.slides()).toEqual([
            expect.objectContaining({
                title: 'Only',
                backdropSource: 'backdrop',
                backdropUrl: 'https://image.tmdb.org/t/p/w1280/only.jpg',
            }),
        ]);
        expect(presenter.loading()).toBe(false);
    });

    it('asks TMDB for its original backdrop on a screen wider than 1280 px', () => {
        recentItems.set([]);
        favorites.set([]);
        addedItems.set([
            {
                ...film(1, 'Wide'),
                backdrop_url: 'https://image.tmdb.org/t/p/w1280/wide.jpg',
            },
        ]);
        const [slide] = create(2560).slides();

        expect(slide.backdropUrl).toBe(
            'https://image.tmdb.org/t/p/original/wide.jpg'
        );
    });

    it('keeps the skeleton until every source that can feature a title has loaded', () => {
        // J1 profile: no history, no favourites; the Xtream recently-added
        // query runs after the favourites and features the only slide.
        recentItems.set([]);
        favorites.set([]);
        addedItems.set([]);
        recentLoading.set(true);
        favoritesLoading.set(true);
        addedLoading.set(true);
        const presenter = create();
        expect(presenter.loading()).toBe(true);

        recentLoading.set(false);
        expect(presenter.loading()).toBe(true);

        favoritesLoading.set(false);
        expect(presenter.loading()).toBe(true);

        addedItems.set([import1]);
        addedLoading.set(false);
        expect(presenter.slides().map((slide) => slide.kind)).toEqual([
            'added',
        ]);
        expect(presenter.loading()).toBe(false);
    });

    it('drops the skeleton once every source has loaded with nothing to feature', () => {
        recentItems.set([]);
        favorites.set([]);
        addedItems.set([]);
        addedLoading.set(true);
        const presenter = create();
        expect(presenter.loading()).toBe(true);

        addedLoading.set(false);
        expect(presenter.loading()).toBe(false);
        expect(presenter.slides()).toEqual([]);
    });

    it('shows a slide without waiting for the slower sources', () => {
        favoritesLoading.set(true);
        addedLoading.set(true);

        expect(create().loading()).toBe(false);
    });

    it('keeps the skeleton until playback positions tell finished titles apart', () => {
        // History only: until the positions arrive the newest row could be a
        // finished title, so neither a resume slide nor the history fallback
        // may stand in for the slide that follows.
        recentItems.set([watchedMovie, series]);
        favorites.set([]);
        addedItems.set([]);
        positionsSettled.set(false);
        const presenter = create();
        expect(presenter.slides()).toEqual([]);
        expect(presenter.loading()).toBe(true);

        positionsSettled.set(true);
        expect(
            presenter.slides().map((slide) => [slide.kind, slide.title])
        ).toEqual([['continue', 'Synthetic Series Beta']]);
        expect(presenter.loading()).toBe(false);
    });

    it('never waits for a channel: a history of channels alone shows no showcase at once', () => {
        recentItems.set([{ ...series, id: 30, type: 'live' }]);
        favorites.set([channel]);
        addedItems.set([]);
        const presenter = create();

        expect(presenter.slides()).toEqual([]);
        expect(presenter.loading()).toBe(false);
    });

    it('does not bring the skeleton back once it has gone', () => {
        recentItems.set([]);
        favorites.set([]);
        addedItems.set([]);
        const presenter = create();
        expect(presenter.loading()).toBe(false);

        // A later reload of the additions must not insert the skeleton
        // above content that is already placed.
        addedLoading.set(true);
        expect(presenter.loading()).toBe(false);
    });

    // The old Aurora's Films opened on the home page's showcase, with its own
    // titles (Hugo, 17 Nov 2026 at 13:22: "films on garde comme l'ancien
    // avec la vitrine").
    describe('with titles a page gives it (Films)', () => {
        const filmsOwn = (
            sources: DashboardHeroSource[],
            loading = false
        ): {
            sources: ReturnType<typeof signal<DashboardHeroSource[]>>;
            loading: ReturnType<typeof signal<boolean>>;
        } => ({ sources: signal(sources), loading: signal(loading) });

        it('features those titles, not the home page’s', () => {
            const own = filmsOwn([{ kind: 'added', item: import1 }]);
            const presenter = create(1024, own);

            expect(
                presenter.slides().map((slide) => [slide.kind, slide.title])
            ).toEqual([['added', 'Parallel Stories']]);
        });

        // The old Films showcase's third round (`.heroRond`): it opens the
        // film's page, which starts its own download on arrival.
        it('gives each film its download round where Films offers it, never on the home page', () => {
            const titles: DashboardHeroSource[] = [
                { kind: 'added', item: import1 },
                { kind: 'added', item: show(2) },
            ];
            const offersDownload = signal(true);
            const presenter = create(1024, {
                ...filmsOwn(titles),
                offersDownload,
            });

            const [movie, other] = presenter.slides();
            expect(movie.download).toEqual({
                labelKey: 'WORKSPACE.DASHBOARD.HERO_DOWNLOAD',
                icon: 'download',
                link: ['/added', '5'],
                state: { added: true, downloadOnArrival: true },
                testId: 'dashboard-hero-download',
            });
            // A series downloads episode by episode, from its own page.
            expect(other.download).toBeNull();

            offersDownload.set(false);
            expect(presenter.slides()[0].download).toBeNull();
        });

        it('offers no download round where the page does not say it does', () => {
            const presenter = create(
                1024,
                filmsOwn([{ kind: 'added', item: import1 }])
            );
            expect(presenter.slides()[0].download).toBeNull();
        });

        it('offers no download round on the home page', () => {
            expect(
                create()
                    .slides()
                    .map((slide) => slide.download)
            ).toEqual([null, null, null]);
        });

        it('keeps its skeleton while those titles load, and only then', () => {
            // The home page's sources still loading do not hold it.
            recentLoading.set(true);
            favoritesLoading.set(true);
            const own = filmsOwn([], true);
            const presenter = create(1024, own);
            expect(presenter.loading()).toBe(true);

            own.loading.set(false);
            expect(presenter.loading()).toBe(false);
            expect(presenter.slides()).toEqual([]);
        });

        it('does not take the home page’s place in the titles Films avoids', () => {
            create(1024, filmsOwn([{ kind: 'added', item: import1 }]));
            TestBed.tick();

            expect(TestBed.inject(DashboardHeroShownTitles).keys().size).toBe(
                0
            );
        });

        it('tells Films which titles the home page features', () => {
            create();
            TestBed.tick();

            expect([
                ...TestBed.inject(DashboardHeroShownTitles).keys(),
            ]).toEqual(
                [import1, series, favoriteFilm].map((item) =>
                    dashboardHeroItemKey(item)
                )
            );
        });

        const noWide = (id: number): PortalAddedItem => ({
            ...film(id),
            backdrop_url: undefined,
            poster_url: `https://images.example.test/poster-${id}.jpg`,
        });
        const added = (items: PortalAddedItem[]): DashboardHeroSource[] =>
            items.map((item) => ({ kind: 'added', item }));

        it('gives the place of a film with no wide image to the next, five at most, as the home page does', () => {
            const presenter = create(
                1024,
                filmsOwn(
                    added([
                        noWide(1),
                        film(2),
                        film(3),
                        noWide(4),
                        film(5),
                        film(6),
                        film(7),
                        film(8),
                    ])
                )
            );

            expect(presenter.slides().map((slide) => slide.title)).toEqual([
                'Film 2',
                'Film 3',
                'Film 5',
                'Film 6',
                'Film 7',
            ]);
        });

        it('shows the posters when none of its films has a wide image', () => {
            const presenter = create(
                1024,
                filmsOwn(added([noWide(1), noWide(2)]))
            );

            expect(presenter.slides().map((slide) => slide.title)).toEqual([
                'Film 1',
                'Film 2',
            ]);
        });

        it('never features a channel, even one a page gives it', () => {
            const presenter = create(
                1024,
                filmsOwn([
                    { kind: 'added', item: { ...film(1), type: 'live' } },
                    { kind: 'added', item: film(2) },
                ])
            );

            expect(presenter.slides().map((slide) => slide.title)).toEqual([
                'Film 2',
            ]);
        });

        it('leaves the launch draw to the home page: what Films shows does not sit out the next launch', () => {
            create(1024, filmsOwn(added([film(1), film(2)])));
            TestBed.tick();

            expect(remember).not.toHaveBeenCalled();
        });

        // #11 (27 Nov 2026): Series' first card 426 → 550 ms once the newest
        // titles carried their provider's backdrop (`ee605f10d`): its
        // `original` decoded in the frames that drew the grid. Films and
        // Series decode each wide image apart, before a slide shows it.
        describe('each wide image decoded apart first (#11)', () => {
            const pending = () => {
                const done: Record<string, () => void> = {};
                const failed: Record<string, () => void> = {};
                decodeImage = jest.fn(
                    (url: string) =>
                        new Promise<void>((resolve, reject) => {
                            done[url] = resolve;
                            failed[url] = () => reject(new Error('404'));
                        })
                );
                return { done, failed };
            };
            const settle = async () => {
                await Promise.resolve();
                await Promise.resolve();
            };

            it('shows no slide with a wide image before it is decoded, then shows it', async () => {
                const { done } = pending();
                const presenter = create(
                    1024,
                    filmsOwn(added([film(1), film(2)])),
                    true
                );
                TestBed.tick();

                expect(decodeImage.mock.calls.map(([url]) => url)).toEqual([
                    import1.backdrop_url,
                ]);
                // Still decoding: its place is kept, off screen, under the
                // skeleton — never a poster, never a blank in its place.
                expect(presenter.slides()).toEqual([]);
                expect(presenter.loading()).toBe(true);

                done[import1.backdrop_url as string]();
                await settle();
                expect(
                    presenter
                        .slides()
                        .map((slide) => [
                            slide.title,
                            slide.backdropUrl,
                            slide.backdropSource,
                        ])
                ).toEqual([
                    ['Film 1', import1.backdrop_url, 'backdrop'],
                    ['Film 2', import1.backdrop_url, 'backdrop'],
                ]);
                expect(presenter.loading()).toBe(false);
            });

            it('gives the place of a title whose wide image fails to decode to the next', async () => {
                const { done, failed } = pending();
                const wide = (id: number): PortalAddedItem => ({
                    ...film(id),
                    backdrop_url: `https://images.example.test/wide-${id}.jpg`,
                });
                const presenter = create(
                    1024,
                    filmsOwn(added([wide(1), wide(2), wide(3)])),
                    true
                );
                TestBed.tick();

                failed['https://images.example.test/wide-1.jpg']();
                done['https://images.example.test/wide-2.jpg']();
                await settle();
                TestBed.tick();
                done['https://images.example.test/wide-3.jpg']?.();
                await settle();

                expect(presenter.slides().map((slide) => slide.title)).toEqual([
                    'Film 2',
                    'Film 3',
                ]);
            });

            it('decodes TMDB’s wide image with text apart too, when the provider has none', async () => {
                const { done } = pending();
                tmdbEnabled.set(true);
                getExtras.mockResolvedValue({
                    backdropUrl: 'https://tmdb/titled.jpg',
                    textlessBackdropUrl: null,
                    rating: null,
                    genres: [],
                    overview: null,
                    year: null,
                });
                const presenter = create(
                    1024,
                    filmsOwn(added([noWide(1)])),
                    true
                );
                TestBed.tick();
                await settle();
                TestBed.tick();

                expect(decodeImage).toHaveBeenCalledWith(
                    'https://tmdb/titled.jpg'
                );
                expect(presenter.slides()).toEqual([]);

                done['https://tmdb/titled.jpg']();
                await settle();
                expect(presenter.slides()[0]).toMatchObject({
                    title: 'Film 1',
                    backdropUrl: 'https://tmdb/titled.jpg',
                    backdropSource: 'backdrop',
                });
            });

            it('leaves the home page showing its wide images at once', () => {
                pending();
                const presenter = create();

                expect(beta(presenter)).toMatchObject({
                    backdropUrl: series.backdrop_url,
                    backdropSource: 'backdrop',
                });
            });
        });

        it('gives each title its second image with no text, sized as its first, and none on the home page (C261)', async () => {
            const settle = async () => {
                await Promise.resolve();
                await Promise.resolve();
            };
            tmdbEnabled.set(true);
            // The textless one is decoded before it shows; the default
            // decoder never answers.
            decodeImage.mockResolvedValue(undefined);
            getExtras.mockResolvedValue({
                backdropUrl: 'https://image.tmdb.org/t/p/w1280/titled.jpg',
                textlessBackdropUrl:
                    'https://image.tmdb.org/t/p/w1280/plain.jpg',
                secondBackdropUrl:
                    'https://image.tmdb.org/t/p/w1280/second.jpg',
                rating: null,
                genres: [],
                overview: null,
                year: null,
            });
            for (const screenPixels of [1024, 2560]) {
                TestBed.resetTestingModule();
                const films = create(
                    screenPixels,
                    filmsOwn(added([noWide(1)]))
                );
                TestBed.tick();
                await settle();
                TestBed.tick();
                await settle();
                TestBed.tick();
                const [shown] = films.slides();
                expect(shown.backdropUrl).toMatch(/\/plain\.jpg$/);
                // The same size as the first: only the file differs.
                expect(films.secondImages().get(shown.id)).toBe(
                    shown.backdropUrl!.replace('/plain.jpg', '/second.jpg')
                );
            }

            TestBed.resetTestingModule();
            addedItems.set([noWide(1)]);
            const home = create(2560);
            TestBed.tick();
            await settle();
            TestBed.tick();
            expect(home.slides().length).toBeGreaterThan(0);
            expect(home.secondImages().size).toBe(0);
        });
    });
});
