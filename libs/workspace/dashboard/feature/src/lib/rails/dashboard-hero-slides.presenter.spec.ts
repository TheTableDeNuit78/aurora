import { TestBed } from '@angular/core/testing';
import {
    titlesToldApartByCountry,
    type PortalActivityItem,
    type PortalAddedItem,
} from '@iptvnator/shared/interfaces';
import {
    HIDDEN_TITLES_STORAGE_KEY,
    XtreamHiddenTitlesService,
} from '@iptvnator/portal/xtream/data-access';
import {
    tellTmdbTitleChoice,
    tmdbMatchTitleKey,
    type TmdbMatchChoice,
} from '@iptvnator/services';
import type { DashboardHeroTmdbExtras } from './dashboard-hero-tmdb.service';
import {
    dashboardHeroActionsFor,
    type DashboardHeroActionData,
} from './dashboard-hero-actions';
import {
    dashboardHeroItemKey,
    type DashboardHeroSource,
} from './dashboard-hero-slides.utils';
import {
    addedItems,
    addedLoading,
    beta,
    channel,
    create,
    decodeImage,
    drawOrder,
    favoriteFilm,
    favorites,
    favoritesLoading,
    film,
    getExtras,
    import1,
    positionsSettled,
    recentItems,
    recentLoading,
    remember,
    resetHeroSlidesPresenterState,
    series,
    setApartKeys,
    show,
    slideOfKind,
    starredIds,
    tmdbEnabled,
    tmdbLanguage,
    toggleXtreamFavorite,
    watchedMovie,
} from './dashboard-hero-slides.presenter.spec-helpers';
import { cutThenBack } from './dashboard-rail.spec-helpers';

// The titles, the fakes and `create` are shared with
// dashboard-hero-slides.presenter.films.spec.ts (a page's own titles).
describe('DashboardHeroSlidesPresenter', () => {
    beforeEach(resetHeroSlidesPresenterState);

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
    // C441 A: each row builds its keys inside the test (Stryker ties to a test
    // only the code run between its start and its end); the first column keeps
    // the name the row printed before (%p of the value).
    it.each([
        [
            'Set {"FR|ghosts"}',
            () =>
                titlesToldApartByCountry([
                    'FR - Ghosts (US)',
                    'FR - Ghosts (GB)',
                ]),
        ],
        ['Set {}', () => new Set<string>()],
        ['null', () => null],
    ])(
        'keeps a closing country only where the account needs it (%s)',
        (_printed, buildKeys) => {
            const keys = buildKeys();
            recentItems.set([]);
            favorites.set([{ ...favoriteFilm, title: 'FR - Ghosts (US)' }]);
            addedItems.set([]);
            setApartKeys(keys);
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

    // Hugo's choice C120 1 (24 Nov 2026): « Un clic sur le titre ouvre la
    // fiche » — the page « Lire » opens, without ever playing there.
    it('links every title to its own page, never asking it to play', () => {
        const presenter = create();

        expect(slideOfKind(presenter, 'continue').detailLink).toEqual({
            link: ['/recent', '1'],
            state: { resume: false },
        });
        expect(slideOfKind(presenter, 'favorite').detailLink).toEqual({
            link: ['/favorite', '4'],
            state: { fav: true },
        });
        const added = slideOfKind(presenter, 'added');
        expect(added.primaryAction.state).toMatchObject({
            playOnArrival: true,
        });
        expect(added.detailLink).toEqual({
            link: ['/added', '5'],
            state: { added: true },
        });
    });

    it('opens a finished fallback title on its page from its title too', () => {
        recentItems.set([watchedMovie]);
        favorites.set([]);
        addedItems.set([]);
        const [fallback] = create().slides();

        expect(fallback.detailLink).toEqual({
            link: ['/recent', '2'],
            state: { resume: false },
        });
    });

    it('leaves a channel title without a link: a channel has no page', () => {
        const live = {
            kind: 'recent',
            item: { ...watchedMovie, type: 'live' },
        };
        const data: DashboardHeroActionData = {
            getGlobalFavoriteLink: () => ['/favorite'],
            getGlobalFavoriteNavigationState: () => ({}),
            getRecentlyAddedLink: () => ['/added'],
            getRecentlyAddedNavigationState: () => ({}),
            getRecentItemLink: () => ['/recent', 'live'],
            getRecentItemNavigationState: () => ({ live: true }),
            getRecentItemDetailNavigationState: () => ({ resume: false }),
            getRecentItemResumeNavigation: () => null,
        };

        expect(
            dashboardHeroActionsFor(
                data,
                live as DashboardHeroSource,
                null,
                'live'
            )
        ).toMatchObject({
            primaryAction: { labelKey: 'WORKSPACE.DASHBOARD.HERO_WATCH_LIVE' },
            detailLink: null,
        });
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

        // TMDB off: the series has no wide image left, so the wide images
        // no longer fill every place — the showcase keeps its three titles,
        // in posters, never one beside a wide image (C529 B, 12 Dec 2026).
        tmdbEnabled.set(false);
        expect(presenter.slides().map((slide) => slide.title)).toEqual([
            'Parallel Stories',
            'Synthetic Series Beta',
            'Synthetic Film Gamma',
        ]);
        expect(
            presenter
                .slides()
                .some((slide) => slide.backdropSource === 'backdrop')
        ).toBe(false);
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

        // DEFAUT-VITRINE-IMAGE-DE-L-ANCIEN-FILM-F7: a title he put right on
        // its sheet, with no such image: TMDB's, never the row's, which is
        // the first match's.
        const choose = (choice: TmdbMatchChoice | null) => {
            const key = tmdbMatchTitleKey('movie', series.title) as string;
            if (choice) localStorage.setItem(key, JSON.stringify(choice));
            else localStorage.removeItem(key);
            const { title } = series;
            tellTmdbTitleChoice({ mediaType: 'movie', title, choice });
        };
        choose({ mode: 'manual', tmdbId: 2, title: 'Another' });
        expect(beta(presenter).backdropUrl).toBe('https://tmdb/titled.jpg');
        choose(null);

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

        // DEFAUT-IMAGES-PAS-REVENUES-AVEC-INTERNET-F7: a cut broke it; the
        // network back, it is asked for once more, and shown.
        decodeImage.mockResolvedValue(undefined);
        cutThenBack();
        await Promise.resolve();
        expect(decodeImage).toHaveBeenCalledTimes(2);
        expect(beta(presenter).backdropUrl).toBe('https://tmdb/missing.jpg');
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

    // C529 B (Hugo, 12 Dec 2026 at 13:35): the posters stay until the wide
    // images fill every place — never fewer titles, and never a poster
    // beside a wide image (17 Nov 2026 at 22:12).
    it('keeps the posters until the wide images fill every place', () => {
        recentItems.set([{ ...series, backdrop_url: undefined }]);
        favorites.set([favoriteFilm]);
        addedItems.set([]);
        const presenter = create();

        // Gamma's wide image stays off: it has no poster, so its stage.
        expect(
            presenter
                .slides()
                .map((slide) => [slide.title, slide.backdropSource])
        ).toEqual([
            ['Synthetic Series Beta', 'poster'],
            ['Synthetic Film Gamma', 'fallback'],
        ]);
    });

    // 4-VITRINE-RETOUR-UNE-DIAPO-F4: back from a title's sheet, that title
    // alone had a wide image, and five slides fell to one.
    it('keeps its five posters when one title gains a wide image, then turns wide once all have one', () => {
        recentItems.set([]);
        favorites.set([]);
        const wide = (id: PortalAddedItem['id']) =>
            `https://images.example.test/${id}-wide.jpg`;
        const titles = [film(1), show(2), film(3), show(4), film(5)].map(
            (item): PortalAddedItem => ({
                ...item,
                backdrop_url: undefined,
                poster_url: `https://images.example.test/${item.id}-poster.jpg`,
            })
        );
        addedItems.set(titles);
        const presenter = create();
        const shown = () =>
            presenter.slides().map((slide) => slide.backdropSource);
        expect(shown()).toEqual(Array(5).fill('poster'));

        addedItems.set([
            { ...titles[0], backdrop_url: wide(1) },
            ...titles.slice(1),
        ]);
        expect(shown()).toEqual(Array(5).fill('poster'));

        addedItems.set(
            titles.map((item) => ({ ...item, backdrop_url: wide(item.id) }))
        );
        expect(shown()).toEqual(Array(5).fill('backdrop'));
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

    it('shows a slide without waiting for the slower favourites', () => {
        recentItems.set([]);
        favorites.set([]);
        recentLoading.set(true);
        favoritesLoading.set(true);

        const presenter = create();
        expect(presenter.slides().map((slide) => slide.kind)).toEqual([
            'added',
        ]);
        expect(presenter.loading()).toBe(false);
    });

    // 3R-ACCUEIL-VITRINE-FAVORI-AVANT-NOUVEAUTES-F4 (Hugo, 20 Dec 2026 at
    // 12:34 and 12:50): a favourite stood on the hero at launch, then changed.
    describe('the newest titles still on their first read', () => {
        const newest = [film(1), show(2), film(3), show(4), film(5)];
        const titles = (presenter: ReturnType<typeof create>) =>
            presenter.slides().map((slide) => slide.title);

        beforeEach(() => {
            addedItems.set([]);
            addedLoading.set(true);
        });

        it('never shows a title of his own that the newest ones replace', () => {
            const presenter = create();
            TestBed.tick();
            expect(presenter.slides()).toEqual([]);
            expect(presenter.loading()).toBe(true);

            // As the service does: the titles first, then the end of the read.
            addedItems.set(newest);
            expect(titles(presenter)).toEqual([
                'Film 1',
                'Show 2',
                'Film 3',
                'Show 4',
                'Film 5',
            ]);
            addedLoading.set(false);
            expect(titles(presenter)).toEqual([
                'Film 1',
                'Show 2',
                'Film 3',
                'Show 4',
                'Film 5',
            ]);
            expect(presenter.loading()).toBe(false);
        });

        it('keeps the history fallback back too', () => {
            recentItems.set([watchedMovie]);
            favorites.set([]);
            const presenter = create();
            expect(presenter.slides()).toEqual([]);

            addedLoading.set(false);
            expect(presenter.slides().map((slide) => slide.kind)).toEqual([
                'recent',
            ]);
        });

        it('shows his own titles once the read ends with nothing new', () => {
            const presenter = create();
            addedLoading.set(false);
            expect(presenter.slides().map((slide) => slide.kind)).toEqual([
                'continue',
                'favorite',
            ]);
            expect(presenter.loading()).toBe(false);
        });

        it('asks TMDB for none of his titles meanwhile', () => {
            tmdbEnabled.set(true);
            create();
            TestBed.tick();
            expect(getExtras).not.toHaveBeenCalled();
        });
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

    it('holds its place as soon as a title waits for its wide image, even once the skeleton has gone', async () => {
        // The home page opened without an account, then with its first one:
        // the showcase came half a second after « Nouveautés » and pushed it
        // down (3R-E2E-SHEET-HOVER-796-INSTABLE-F2).
        tmdbEnabled.set(true);
        recentItems.set([]);
        favorites.set([]);
        addedItems.set([]);
        const presenter = create();
        expect(presenter.loading()).toBe(false);

        let answer!: (extras: DashboardHeroTmdbExtras | null) => void;
        getExtras.mockImplementation(
            () => new Promise((resolve) => (answer = resolve))
        );
        addedItems.set([{ ...film(1, 'Only'), backdrop_url: undefined }]);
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
        expect(presenter.slides()).toHaveLength(1);
        expect(presenter.loading()).toBe(false);

        // The title gone, a later reload still brings no skeleton back.
        addedItems.set([]);
        addedLoading.set(true);
        expect(presenter.loading()).toBe(false);
    });
});
