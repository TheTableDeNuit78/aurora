import {
    EnvironmentInjector,
    createEnvironmentInjector,
    signal,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
    announceContentLanguageChange,
    NetworkStatusService,
} from '@iptvnator/services';
import { XTREAM_CATALOG_CHANGED_EVENT } from '@iptvnator/services/xtream-daily-refresh';
import type { CatalogTitleMatch } from '@iptvnator/shared/interfaces';
import {
    DashboardUpcomingService,
    type DashboardUpcomingEpisode,
} from '@iptvnator/workspace/dashboard/data-access';
import { TranslateService } from '@ngx-translate/core';
import type { DashboardRailCard } from './dashboard-rail.component';
import {
    connectDashboardTmdbRails,
    dashboardTmdbCardCatalog,
    dashboardTmdbCardSubtitle,
    type DashboardTmdbRailsHost,
} from './dashboard-tmdb-rails';
import { injectDashboardUpcoming } from './dashboard-upcoming';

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
    const answers = (): Promise<void | 'failed'> => Promise.resolve();
    const trendingLoad = jest.fn(answers);
    const recommendationsLoad = jest.fn(answers);
    const host: DashboardTmdbRailsHost = {
        dashboardRails: () => ({
            tmdbTrending: state.trending(),
            tmdbRecommendations: state.recommendations(),
        }),
        languageTick: () => 0,
        data: {
            globalFavoritesLoaded: () => state.favoritesLoaded(),
            continueWatchingSettled: () => state.continueWatchingSettled(),
            globalRecentVodItems: () => [],
            watchedVodItems: () => state.recentVod(),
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

    // 5-ESSAI-RECOMMANDATIONS-120-A-DEUX-INSTABLE-F3: before, a rail whose
    // load failed stayed away until the next visit to the Home.
    it('asks a rail that failed again, a few times, then when the network is back, and never once he left', async () => {
        jest.useFakeTimers();
        const online = signal(true);
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: NetworkStatusService,
                    useValue: { online, check: () => online() },
                },
            ],
        });
        try {
            const { state, trendingLoad, recommendationsLoad, injector } =
                connect();
            trendingLoad.mockResolvedValueOnce('failed');
            recommendationsLoad.mockResolvedValue('failed');
            state.favoritesLoaded.set(true);
            state.continueWatchingSettled.set(true);
            TestBed.tick();

            await jest.advanceTimersByTimeAsync(2_000);
            // Asked again quietly: a retry draws no waiting row.
            expect(recommendationsLoad.mock.calls).toEqual([[false], [true]]);
            expect(trendingLoad).toHaveBeenCalledTimes(2);
            await jest.advanceTimersByTimeAsync(10_000);
            expect(recommendationsLoad).toHaveBeenCalledTimes(3);
            await jest.advanceTimersByTimeAsync(600_000);
            expect(recommendationsLoad).toHaveBeenCalledTimes(4);

            online.set(false);
            TestBed.tick();
            await jest.advanceTimersByTimeAsync(600_000);
            expect(recommendationsLoad).toHaveBeenCalledTimes(4);
            online.set(true);
            TestBed.tick();
            await jest.advanceTimersByTimeAsync(0);
            expect(recommendationsLoad).toHaveBeenCalledTimes(5);

            // Still no network after the last try: every minute, as Chromium
            // can miss « online ».
            online.set(false);
            TestBed.tick();
            await jest.advanceTimersByTimeAsync(72_000);
            expect(recommendationsLoad).toHaveBeenCalledTimes(8);
            await jest.advanceTimersByTimeAsync(120_000);
            expect(recommendationsLoad).toHaveBeenCalledTimes(10);
            // The one that answered is left alone throughout.
            expect(trendingLoad).toHaveBeenCalledTimes(2);

            // Left with one row loading and the other about to be asked.
            let tell!: (answer: 'failed') => void;
            trendingLoad.mockReturnValueOnce(
                new Promise((done) => (tell = done))
            );
            announceContentLanguageChange();
            TestBed.tick();
            await jest.advanceTimersByTimeAsync(0);
            expect(recommendationsLoad).toHaveBeenCalledTimes(11);
            injector.destroy();
            tell('failed');
            await jest.advanceTimersByTimeAsync(600_000);
            expect(recommendationsLoad).toHaveBeenCalledTimes(11);
            expect(trendingLoad).toHaveBeenCalledTimes(3);
        } finally {
            jest.useRealTimers();
        }
    });
});

// Idea 77 (IDEES-DEC-2026.md:806): « Cette semaine dans tes séries ».
describe('injectDashboardUpcoming', () => {
    /** What the row knows: here, the episodes it would show. */
    type Known = { episodes?: DashboardUpcomingEpisode[] };
    const WORDS: Record<string, string> = {
        'PORTALS.DETAIL.NEXT_EPISODE_TODAY': "aujourd'hui",
        'PORTALS.DETAIL.NEXT_EPISODE_TOMORROW': 'demain',
    };
    const loaded = signal(true);
    const settled = signal(true);
    const recentVod = signal<unknown[]>([]);
    const on = signal(true);
    const available = signal(true);
    let service: {
        answers: Known;
        readonly isAvailable: boolean;
        week: jest.Mock;
        isExpected: jest.Mock;
        load: jest.Mock;
    };

    const episode = (title: string, date: string) =>
        ({
            series: { from: 'recent', item: { title } },
            season: 3,
            episode: 7,
            date,
        }) as unknown as DashboardUpcomingEpisode;

    let home: EnvironmentInjector | undefined;

    /** The home page opened: a new row, on the same service. */
    function openHome() {
        home?.destroy();
        const injector = createEnvironmentInjector(
            [
                { provide: DashboardUpcomingService, useValue: service },
                {
                    provide: TranslateService,
                    useValue: {
                        currentLang: 'fr',
                        instant: (
                            key: string,
                            values?: { season: number; episode: number }
                        ) =>
                            values
                                ? `S${values.season}·E${values.episode}`
                                : WORDS[key],
                    },
                },
            ],
            TestBed.inject(EnvironmentInjector)
        );
        home = injector;
        const row = injector.runInContext(() =>
            injectDashboardUpcoming({
                rails: () => ({ upcomingEpisodes: on() }),
                data: {
                    globalFavoritesLoaded: () => loaded(),
                    continueWatchingSettled: () => settled(),
                    globalRecentVodItems: () => recentVod(),
                    watchedVodItems: () => [],
                    globalFavoriteItems: () => [],
                    playlists: () => [],
                },
                languageTick: () => 0,
                // The card « Reprendre » shows of it, with all it says there.
                seriesCard: ({ item }) =>
                    ({
                        id: `recent-${item.title}`,
                        title: item.title,
                        subtitle: 'S1·E4',
                        imageUrl: 'poster.jpg',
                        contentType: 'series',
                        link: ['/series', '7'],
                        episodeBadge: 'S1·E4',
                        watchProgress: 40,
                        remainingLabel: '20 min',
                        actions: [{ id: 'remove' }],
                        favorite: { active: true },
                    }) as unknown as DashboardRailCard,
            })
        );
        TestBed.tick();
        return row;
    }

    beforeEach(() => {
        // Sunday 22 November 2026.
        jest.useFakeTimers({ now: new Date(2026, 10, 22, 12) });
        for (const state of [loaded, settled, on, available]) state.set(true);
        recentVod.set([]);
        service = {
            answers: {},
            get isAvailable() {
                return available();
            },
            week: jest.fn(({ episodes }: Known) => episodes ?? []),
            isExpected: jest.fn(() => true),
            load: jest.fn(() => Promise.resolve()),
        };
    });

    afterEach(() => {
        home?.destroy();
        home = undefined;
        jest.useRealTimers();
    });

    it('says the episode on the poster and its day under the name, and nothing of where he is in it', () => {
        service.answers = {
            episodes: [
                episode('Silo', '2026-11-22'),
                episode('Dark', '2026-11-23'),
                episode('Fallout', '2026-11-26'),
            ],
        };

        const cards = openHome().cards();

        expect(cards.map(({ title, subtitle }) => [title, subtitle])).toEqual([
            ['Silo', "Aujourd'hui"],
            ['Dark', 'Demain'],
            ['Fallout', 'Jeudi 26 nov.'],
        ]);
        expect(cards[0]).toEqual({
            id: 'upcoming-recent-Silo',
            title: 'Silo',
            subtitle: "Aujourd'hui",
            posterBadge: 'S3·E7',
            imageUrl: 'poster.jpg',
            contentType: 'series',
            link: ['/series', '7'],
        });
        expect(service.week).toHaveBeenCalledWith(
            service.answers,
            '2026-11-22'
        );
    });

    it('is away, and its place too, with its row or TMDB turned off', () => {
        service.answers = { episodes: [episode('Silo', '2026-11-22')] };
        const row = openHome();
        expect([row.cards().length, row.expected()]).toEqual([1, true]);

        on.set(false);
        expect([row.cards().length, row.expected()]).toEqual([0, false]);

        on.set(true);
        available.set(false);
        expect([row.cards().length, row.expected()]).toEqual([0, false]);
    });

    it('shows what it learns at the next visit, never under his eyes', () => {
        const row = openHome();
        expect(row.cards()).toEqual([]);

        service.answers = { episodes: [episode('Silo', '2026-11-22')] };
        recentVod.set([{ title: 'Silo' }]);
        on.set(false);
        on.set(true);
        TestBed.tick();
        expect(row.cards()).toEqual([]);

        expect(openHome().cards()).toHaveLength(1);
    });

    it.each([
        [
            'shown again',
            () => document.dispatchEvent(new Event('visibilitychange')),
        ],
        ['in front again', () => window.dispatchEvent(new Event('focus'))],
    ])(
        'left open, is of the day Aurora is %s, and asks that day',
        (_what, back) => {
            const silo = episode('Silo', '2026-11-22');
            const dark = episode('Dark', '2026-11-23');
            service.answers = { episodes: [silo, dark] };
            const row = openHome();
            const days = () =>
                row.cards().map(({ title, subtitle }) => [title, subtitle]);
            const evening = [
                ['Silo', "Aujourd'hui"],
                ['Dark', 'Demain'],
            ];
            expect(days()).toEqual(evening);

            // The same evening: nothing moves, whatever it learned.
            service.answers = { episodes: [dark] };
            back();
            TestBed.tick();
            expect(days()).toEqual(evening);
            expect(service.load).toHaveBeenCalledTimes(1);

            jest.setSystemTime(new Date(2026, 10, 23, 8));
            back();
            TestBed.tick();
            expect(days()).toEqual([['Dark', "Aujourd'hui"]]);
            expect(row.expected()).toBe(true);
            for (const read of [service.week, service.isExpected])
                expect(read).toHaveBeenLastCalledWith(
                    service.answers,
                    '2026-11-23'
                );
            expect(service.load).toHaveBeenCalledTimes(2);

            // The page left: it listens no more.
            home?.destroy();
            home = undefined;
            service.answers = {};
            jest.setSystemTime(new Date(2026, 10, 24, 8));
            back();
            expect(days()).toEqual([['Dark', "Aujourd'hui"]]);
        }
    );

    it('asks once the home page’s own reads are through, and again when his history changes', () => {
        loaded.set(false);
        settled.set(false);
        openHome();
        loaded.set(true);
        TestBed.tick();
        expect(service.load).not.toHaveBeenCalled();

        settled.set(true);
        TestBed.tick();
        expect(service.load).toHaveBeenCalledTimes(1);

        recentVod.set([{ title: 'Silo' }]);
        TestBed.tick();
        expect(service.load).toHaveBeenCalledTimes(2);
    });

    it('asks nothing with its row or TMDB turned off', () => {
        on.set(false);
        openHome();
        on.set(true);
        available.set(false);
        TestBed.tick();
        expect(service.load).not.toHaveBeenCalled();

        available.set(true);
        TestBed.tick();
        expect(service.load).toHaveBeenCalledTimes(1);
    });
});
