import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
    CatalogTitleMatchService,
    TmdbEnrichmentService,
    announceContentLanguageChange,
    tellTmdbTitleChoice,
    tmdbMatchTitleKey,
    type TmdbMatchChoice,
} from '@iptvnator/services';
import { XTREAM_CATALOG_CHANGED_EVENT } from '@iptvnator/services/xtream-daily-refresh';
import { hiddenTitleKeysOf } from '@iptvnator/portal/xtream/data-access';
import { CatalogTitleMatch } from '@iptvnator/shared/interfaces';
import { DashboardDataService } from './dashboard-data.service';
import {
    DASHBOARD_KEPT_SEEDS_STORAGE_KEY,
    DashboardRecommendationsService,
} from './dashboard-recommendations.service';

interface ActivityStub {
    source?: string;
    stalker_item?: unknown;
    title: string;
    original_title?: string;
    type: string;
    viewed_at?: string;
}

describe('DashboardRecommendationsService', () => {
    const rec = (id: number, title: string, year = 2010) => ({
        id,
        title,
        release_date: `${year}-01-01`,
        vote_average: 7.5,
        vote_count: 100,
        poster_path: null,
        popularity: 50,
    });

    // Distinct catalog rows per title: cards are deduplicated by the row
    // they resolve to, so a shared id would collapse the whole rail.
    const rowIds = new Map<string, number>();
    const rowIdFor = (title: string): number => {
        const existing = rowIds.get(title);
        if (existing !== undefined) {
            return existing;
        }
        const assigned = rowIds.size + 1;
        rowIds.set(title, assigned);
        return assigned;
    };

    const match = (
        queryTitle: string,
        overrides: Partial<CatalogTitleMatch> = {}
    ): CatalogTitleMatch => ({
        queryTitle,
        playlistId: 'pl-1',
        playlistName: 'My Portal',
        categoryId: 7,
        xtreamId: rowIdFor(queryTitle),
        type: 'movie',
        trailingYear: null,
        ...overrides,
    });

    // Seven recommendations so dropping two (exclusion tests) still leaves
    // the rail at MIN_RECOMMENDATION_MATCHES (5).
    const recTitles = [
        'Inception',
        'Interstellar',
        'Tenet',
        'Dunkirk',
        'Memento',
        'Insomnia',
        'The Prestige',
    ];

    let isEnabled: jest.Mock;
    let enrichMovie: jest.Mock;
    let enrichTv: jest.Mock;
    let getDetailsForMatch: jest.Mock;
    let matchTitles: jest.Mock;
    let recentVod: ActivityStub[];
    let recentAll: ActivityStub[];
    let favorites: ActivityStub[];
    let playlists: { _id: string }[];
    let tmdbLanguage: string;
    let frenchOnly: boolean;
    /** The accounts being deleted, or gone (3B-SUPPR-COMPTE-RAILS). */
    const gone = signal<ReadonlySet<string>>(new Set());
    /** The titles hidden by hand from Films or Series. */
    const hidden = signal(hiddenTitleKeysOf([]));

    /**
     * Switch the fixture to a series seed, so the candidates it produces
     * are `tv`-typed. Exclusion is keyed by media type, so a `movie`-typed
     * candidate could never prove anything about the `series:` keys.
     */
    function seedTvRecommendations(extraTitles: readonly string[]): void {
        recentVod = [{ title: 'The Boys', type: 'series' }];
        recentAll = [...recentVod];
        enrichMovie.mockResolvedValue(null);
        enrichTv.mockResolvedValue({
            recommendations: {
                results: [
                    ...recTitles
                        .slice(0, 5)
                        .map((title, i) => rec(100 + i, title)),
                    ...extraTitles.map((title, i) => rec(200 + i, title)),
                ],
            },
        });
        // The catalog rows a tv candidate can match are series rows —
        // groupTitleMatchesByKey keys them by the match's own type.
        matchTitles.mockImplementation(async (titles: string[]) =>
            titles.map((title) => match(title, { type: 'series' }))
        );
    }

    /** « Choisir dans TMDB » on a film's sheet; null: « Automatique ». */
    function choose(title: string, choice: TmdbMatchChoice | null): void {
        const key = tmdbMatchTitleKey('movie', title) as string;
        if (choice) localStorage.setItem(key, JSON.stringify(choice));
        else localStorage.removeItem(key);
        tellTmdbTitleChoice({ mediaType: 'movie', title, choice });
    }

    /** The titles on the rail, first to last. */
    const titlesOf = (rail: DashboardRecommendationsService): string[] =>
        rail.items().map((item) => item.title);

    function createService(
        options: { matchingAvailable?: boolean } = {}
    ): DashboardRecommendationsService {
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: TmdbEnrichmentService,
                    useValue: {
                        isEnabled,
                        enrichMovie,
                        enrichTv,
                        getDetailsForMatch,
                        language: () => tmdbLanguage,
                    },
                },
                {
                    provide: CatalogTitleMatchService,
                    useValue: {
                        isAvailable: options.matchingAvailable ?? true,
                        lookUpTitles: matchTitles,
                    },
                },
                {
                    provide: DashboardDataService,
                    useValue: {
                        watchedVodItems: () => recentVod,
                        globalRecentItems: () => recentAll,
                        globalFavoriteItems: () => favorites,
                        playlists: () => playlists,
                        frenchContentOnly: () => frenchOnly,
                        isPresentSource: (
                            playlistId: string | null | undefined
                        ) => !playlistId || !gone().has(playlistId),
                        hiddenTitleKeys: hidden,
                    },
                },
            ],
        });
        return TestBed.inject(DashboardRecommendationsService);
    }

    beforeEach(() => {
        isEnabled = jest.fn().mockReturnValue(true);
        enrichMovie = jest.fn().mockResolvedValue({
            recommendations: {
                results: recTitles.map((title, i) => rec(100 + i, title)),
            },
        });
        enrichTv = jest.fn().mockResolvedValue(null);
        getDetailsForMatch = jest.fn().mockResolvedValue(null);
        matchTitles = jest
            .fn()
            .mockImplementation(async (titles: string[]) =>
                titles.map((title) => match(title))
            );
        recentVod = [{ title: 'The Matrix', type: 'movie' }];
        recentAll = [...recentVod];
        favorites = [];
        playlists = [{ _id: 'pl-1' }];
        tmdbLanguage = 'en-US';
        frenchOnly = false;
        gone.set(new Set());
        hidden.set(hiddenTitleKeysOf([]));
        localStorage.clear();
        // Read again: no choice of the test before.
        choose('The Matrix', null);
    });

    it('does not retry an Xtream movie seed as a series', async () => {
        // The Xtream catalog files movies and series apart, so 'movie'
        // is evidence — a same-titled show must not answer for the film.
        recentVod = [
            { title: 'Fargo', type: 'movie', source: 'xtream' } as ActivityStub,
        ];
        recentAll = [...recentVod];
        enrichMovie.mockResolvedValue(null);
        const service = createService();

        await service.load();

        expect(enrichTv).not.toHaveBeenCalled();
    });

    // The parental lock left Aurora (Hugo, 17 Nov 2026 at 03:19): no card
    // is withheld on read, so the two relock tests left with it.

    it('does nothing when TMDB is disabled', async () => {
        isEnabled.mockReturnValue(false);
        const service = createService();

        await service.load();

        expect(enrichMovie).not.toHaveBeenCalled();
        expect(service.items()).toEqual([]);
    });

    it('does nothing without the Electron title matcher (PWA)', async () => {
        const service = createService({ matchingAvailable: false });

        await service.load();

        expect(enrichMovie).not.toHaveBeenCalled();
    });

    it('builds the rail from matched seed recommendations', async () => {
        const service = createService();

        await service.load();

        expect(service.items()).toHaveLength(recTitles.length);
        expect(service.items()[0].match.playlistName).toBe('My Portal');
        expect(service.seedTitles()).toEqual(['The Matrix']);
        expect(service.loading()).toBe(false);
    });

    // DEFAUT-VITRINE-CHOIX-TMDB-F2
    it('follows the film he chose by hand for a seed, and leaves out one kept to the provider', async () => {
        const service = createService();
        await service.load();
        expect(service.items()[0].title).toBe('Inception');

        getDetailsForMatch.mockResolvedValue({
            recommendations: {
                results: recTitles
                    .slice(1)
                    .map((title, i) => rec(101 + i, title)),
            },
        });
        choose('The Matrix', {
            mode: 'manual',
            tmdbId: 604,
            title: 'Matrix Reloaded',
        });
        await service.load();
        expect(getDetailsForMatch).toHaveBeenCalledWith('movie', 604);
        expect(titlesOf(service)).toEqual(recTitles.slice(1));

        choose('The Matrix', { mode: 'provider' });
        await service.load();
        expect(service.items()).toEqual([]);
        expect(enrichMovie).toHaveBeenCalledTimes(1);
    });

    it('hides the rail below the minimum match count without latching', async () => {
        matchTitles.mockImplementationOnce(async (titles: string[]) =>
            titles.slice(0, 4).map((title) => match(title))
        );
        const service = createService();

        // Every seed answered: too few cards is a verdict, not a failure.
        await expect(service.load()).resolves.toBeUndefined();
        expect(service.items()).toEqual([]);
        expect(service.seedTitles()).toEqual([]);

        // A transient matcher failure surfaces as an empty result — the
        // next visit must retry instead of hiding the rail all session.
        await service.load();
        expect(service.items()).toHaveLength(recTitles.length);
    });

    it('excludes titles the user already watched or favorited', async () => {
        favorites = [{ title: 'Inception', type: 'movie' }];
        recentAll = [
            ...recentVod,
            { title: 'Interstellar', type: 'movie' },
            // A live channel sharing a rec title must NOT exclude the movie
            { title: 'Tenet', type: 'live' },
        ];
        const service = createService();

        await service.load();

        const titles = titlesOf(service);
        expect(titles).not.toContain('Inception');
        expect(titles).not.toContain('Interstellar');
        expect(titles).toContain('Tenet');
    });

    it('excludes a watched Stalker embedded-VOD series from the tv rail', async () => {
        // The activity row routes into VOD and is stored as 'movie',
        // while TMDB (and the recommendation) knows it as a show — so the
        // exclusion must be indexed under the media type the lookup
        // builder resolved, not the routing one.
        seedTvRecommendations(['Kholod']);
        recentAll = [
            ...recentVod,
            {
                title: 'Kholod',
                type: 'movie',
                stalker_item: {
                    id: '17573',
                    category_id: 'vclub',
                    series: [1, 2, 3],
                    info: { name: 'Kholod' },
                },
            } as ActivityStub,
        ];
        const service = createService();

        await service.load();

        const tvTitles = service
            .items()
            .filter((item) => item.mediaType === 'tv')
            .map((item) => item.title);
        // Guard: the rail really is carrying tv candidates here, so the
        // assertion below cannot pass on an empty list.
        expect(tvTitles.length).toBeGreaterThan(0);
        expect(tvTitles).not.toContain('Kholod');
    });

    it('does not let a watched vclub series exclude a same-named film', async () => {
        // The series routes as 'movie' but is positively identified as a
        // show, so the routing key must not survive and swallow an
        // unrelated movie of the same name.
        enrichMovie.mockResolvedValue({
            recommendations: {
                results: [
                    ...recTitles
                        .slice(0, 5)
                        .map((title, i) => rec(100 + i, title)),
                    rec(200, 'Kholod'),
                ],
            },
        });
        recentAll = [
            ...recentVod,
            {
                title: 'Kholod',
                type: 'movie',
                stalker_item: {
                    id: '17573',
                    category_id: 'vclub',
                    series: [1, 2, 3],
                    info: { name: 'Kholod' },
                },
            } as ActivityStub,
        ];
        const service = createService();

        await service.load();

        expect(titlesOf(service)).toContain('Kholod');
    });

    it('links a known-year recommendation to the year-tagged catalog row', async () => {
        // An untagged "Dune" row could be either cut; "Dune 2021" is
        // positive evidence for this exact film.
        enrichMovie.mockResolvedValue({
            recommendations: {
                results: [
                    ...recTitles
                        .slice(0, 5)
                        .map((title, i) => rec(100 + i, title)),
                    rec(200, 'Dune', 2021),
                ],
            },
        });
        matchTitles.mockImplementation(async (titles: string[]) => {
            const rows: CatalogTitleMatch[] = [];
            for (const title of titles) {
                if (title === 'Dune') {
                    rows.push(
                        match(title, { trailingYear: null, xtreamId: 1984 }),
                        match(title, { trailingYear: 2021, xtreamId: 2021 })
                    );
                } else {
                    rows.push(match(title));
                }
            }
            return rows;
        });
        const service = createService();

        await service.load();

        const dune = service.items().find((item) => item.title === 'Dune');
        expect(dune?.match.xtreamId).toBe(2021);
    });

    it('prefers a year-tagged alias row over an untagged localized one', async () => {
        // "The Hunt" is ambiguous (2012 and 2020 films share it); the
        // original-title alias holds a row tagged with the candidate's
        // own year, which is the stronger evidence whichever alias it
        // came from.
        enrichMovie.mockResolvedValue({
            recommendations: {
                results: [
                    ...recTitles
                        .slice(0, 5)
                        .map((title, i) => rec(100 + i, title)),
                    {
                        ...rec(200, 'The Hunt', 2012),
                        original_title: 'Jagten',
                    },
                ],
            },
        });
        matchTitles.mockImplementation(async (titles: string[]) => {
            const rows: CatalogTitleMatch[] = [];
            for (const title of titles) {
                if (title === 'The Hunt') {
                    rows.push(
                        match(title, { trailingYear: null, xtreamId: 999 })
                    );
                } else if (title === 'Jagten') {
                    rows.push(
                        match(title, { trailingYear: 2012, xtreamId: 2012 })
                    );
                } else {
                    rows.push(match(title));
                }
            }
            return rows;
        });
        const service = createService();

        await service.load();

        const hunt = service.items().find((item) => item.title === 'The Hunt');
        expect(hunt?.match.xtreamId).toBe(2012);
    });

    it('excludes a watched item through its stored original title, whatever he chose on its sheet', async () => {
        // Watched entry stored in the original language; the app now
        // requests TMDB in another one, so the candidate is translated.
        enrichMovie.mockResolvedValue({
            recommendations: {
                results: [
                    ...recTitles
                        .slice(0, 5)
                        .map((title, i) => rec(100 + i, title)),
                    rec(200, 'Inception'),
                ],
            },
        });
        recentAll = [
            ...recentVod,
            {
                title: 'Начало',
                type: 'movie',
                stalker_item: {
                    id: '42',
                    category_id: 'vod',
                    info: { name: 'Начало', o_name: 'Inception' },
                },
            } as ActivityStub,
        ];
        const service = createService();

        await service.load();

        expect(titlesOf(service)).not.toContain('Inception');

        // DEFAUT-VITRINE-CHOIX-TMDB-F2: an Xtream row, its film left to the
        // provider, then put right by hand.
        enrichMovie.mockResolvedValue({
            recommendations: {
                results: recTitles.map((title, i) => rec(100 + i, title)),
            },
        });
        recentAll = [
            ...recentVod,
            {
                title: 'Origine',
                original_title: 'Inception',
                type: 'movie',
                source: 'xtream',
            },
        ];
        const choices: TmdbMatchChoice[] = [
            { mode: 'provider' },
            { mode: 'manual', tmdbId: 604, title: 'Matrix Reloaded' },
        ];
        for (const choice of choices) {
            choose('Origine', choice);
            TestBed.resetTestingModule();
            const next = createService();
            await next.load();
            expect(titlesOf(next)).toEqual(recTitles.slice(1));
        }
    });

    it('does not let a watched film exclude the same-named show', async () => {
        // A plain 'movie' row states nothing about being a series, so the
        // lookup builder's tv retry is a guess — indexing it would make a
        // watched film swallow the unrelated show of the same name.
        seedTvRecommendations(['Fargo']);
        recentAll = [...recentVod, { title: 'Fargo', type: 'movie' }];
        const service = createService();

        await service.load();

        expect(titlesOf(service)).toContain('Fargo');
    });

    it('excludes a watched title stored with a trailing release year', async () => {
        // Panels routinely name the file "Inception 2010"; its exact key
        // can never equal TMDB's canonical "Inception".
        recentAll = [...recentVod, { title: 'Inception 2010', type: 'movie' }];
        const service = createService();

        await service.load();

        expect(titlesOf(service)).not.toContain('Inception');
    });

    it('does not let a year-suffixed title swallow a different film', async () => {
        // "Blade Runner 2049" carries a year in its NAME — the 1982 film
        // shares the base title but is a different movie.
        enrichMovie.mockResolvedValue({
            recommendations: {
                results: [
                    ...recTitles
                        .slice(0, 5)
                        .map((title, i) => rec(100 + i, title)),
                    rec(200, 'Blade Runner', 1982),
                ],
            },
        });
        recentAll = [
            ...recentVod,
            { title: 'Blade Runner 2049', type: 'movie' },
        ];
        const service = createService();

        await service.load();

        expect(titlesOf(service)).toContain('Blade Runner');
    });

    it('drops year-incompatible matches', async () => {
        matchTitles.mockImplementation(async (titles: string[]) =>
            titles.map((title) =>
                match(title, {
                    trailingYear: title === 'Inception' ? 1974 : null,
                })
            )
        );
        const service = createService();

        await service.load();

        expect(titlesOf(service)).not.toContain('Inception');
    });

    it('loads once per seed set and re-seeds when it changes', async () => {
        const service = createService();

        await service.load();
        await service.load();
        expect(enrichMovie).toHaveBeenCalledTimes(1);

        recentVod = [{ title: 'Heat', type: 'movie' }];
        recentAll = [...recentVod];
        await service.load();
        expect(enrichMovie).toHaveBeenCalledTimes(2);
    });

    it('clears the rail when the watch history empties', async () => {
        const service = createService();

        await service.load();
        expect(service.items()).toHaveLength(recTitles.length);

        recentVod = [];
        recentAll = [];
        await service.load();

        expect(service.items()).toEqual([]);
        expect(service.seedTitles()).toEqual([]);
    });

    // Emptying « Reprendre » must not take this rail with it (Hugo, 18 Nov
    // 2026 at 02:23: « les trucs dans reprendre ne doit pas faire
    // disparaitre la 4eme categorie »).
    describe('titles taken out of « Reprendre »', () => {
        const matrix = {
            title: 'The Matrix',
            type: 'movie' as const,
            viewed_at: '2026-11-18T01:00:00.000Z',
        };

        it('still seed the rail once the history has lost them', async () => {
            const service = createService();
            await service.load();
            expect(service.items()).toHaveLength(recTitles.length);

            service.keepAsSeeds([matrix]);
            recentVod = [];
            recentAll = [];
            await service.load();

            expect(service.items()).toHaveLength(recTitles.length);
            expect(service.seedTitles()).toEqual(['The Matrix']);
        });

        it('still seed it at the next launch', async () => {
            createService().keepAsSeeds([matrix]);
            TestBed.resetTestingModule();
            recentVod = [];
            recentAll = [];
            const service = createService();

            await service.load();

            expect(service.items()).toHaveLength(recTitles.length);
            expect(enrichMovie).toHaveBeenCalledWith(
                expect.objectContaining({ title: 'The Matrix' })
            );

            // The copy never reached the disk, or « Vider » was the phone's:
            // the history still has them, and the Home page shows none
            // (5-ESSAI-RECOMMANDATIONS-120-A-DEUX-INSTABLE-F3).
            TestBed.resetTestingModule();
            localStorage.clear();
            recentVod = [
                matrix,
                { title: 'Inception', type: 'movie', viewed_at: '2026-11-17' },
            ];
            const again = createService();
            await again.load();

            expect(again.seedTitles()).toEqual(['The Matrix']);
            expect(again.items()).toHaveLength(recTitles.length - 1);
            expect(titlesOf(again)).not.toContain('Inception');

            // « Vider » here keeps a copy of what the history still has:
            // nothing changed for the rail, nothing is looked up again.
            const lookUps = matchTitles.mock.calls.length;
            again.keepAsSeeds([matrix]);
            await again.load();
            expect(matchTitles).toHaveBeenCalledTimes(lookUps);
        });

        it('stay watched: the rail never recommends them, nor one left to its provider, which takes no seed its place', async () => {
            recentVod = [];
            recentAll = [];
            // DEFAUT-VITRINE-CHOIX-TMDB-F2: « Données du fournisseur ».
            choose('Tenet', { mode: 'provider' });
            createService().keepAsSeeds([
                matrix,
                { title: 'Inception', type: 'movie', viewed_at: '2026-11-17' },
                { title: 'Heat', type: 'movie', viewed_at: '2026-11-16' },
                { title: 'Tenet', type: 'movie', viewed_at: '2026-11-19' },
            ]);
            TestBed.resetTestingModule();
            const service = createService();

            await service.load();

            const titles = titlesOf(service);
            expect(titles).not.toContain('Inception');
            expect(titles).not.toContain('Tenet');
            expect(titles).toContain('Interstellar');
            const looked = enrichMovie.mock.calls.map(
                ([query]: [{ title: string }]) => query.title
            );
            expect(looked).toEqual(['The Matrix', 'Inception', 'Heat']);
        });

        it('are three at most, the most recently watched, and a channel is none', () => {
            const service = createService();
            service.keepAsSeeds([
                { title: 'Old', type: 'movie', viewed_at: '2026-11-01' },
                { title: 'Newest', type: 'series', viewed_at: '2026-11-17' },
                { title: 'A channel', type: 'live', viewed_at: '2026-11-18' },
            ]);
            service.keepAsSeeds([
                { title: 'Middle', type: 'movie', viewed_at: '2026-11-10' },
                { title: 'Older', type: 'movie', viewed_at: '2026-10-01' },
            ]);

            const stored = JSON.parse(
                localStorage.getItem(DASHBOARD_KEPT_SEEDS_STORAGE_KEY) ?? '[]'
            ) as { title: string }[];
            expect(stored.map((seed) => seed.title)).toEqual([
                'Newest',
                'Middle',
                'Old',
            ]);
        });

        it('give way to what was watched since, as in the history', async () => {
            const service = createService();
            service.keepAsSeeds([matrix]);
            recentVod = [
                {
                    title: 'A',
                    type: 'movie',
                    viewed_at: '2026-11-18T02:00:00Z',
                },
                {
                    title: 'B',
                    type: 'movie',
                    viewed_at: '2026-11-18T03:00:00Z',
                },
                {
                    title: 'C',
                    type: 'movie',
                    viewed_at: '2026-11-18T04:00:00Z',
                },
            ] as ActivityStub[];
            recentAll = [...recentVod];

            await service.load();

            const looked = enrichMovie.mock.calls.map(
                ([query]: [{ title: string }]) => query.title
            );
            expect(looked).not.toContain('The Matrix');
        });

        it('follow « Show French content only »', async () => {
            const service = createService();
            service.keepAsSeeds([
                { title: 'EN - Synthetic title', type: 'movie' },
            ]);
            recentVod = [];
            recentAll = [];
            frenchOnly = true;

            await service.load();

            expect(enrichMovie).not.toHaveBeenCalled();
            expect(service.items()).toEqual([]);
        });

        // « Annuler » after « Tout retirer » (Hugo, 24 Nov 2026 at 13:31: the
        // old Aurora's, `accueil.md` 602-603): the titles are back in the
        // history, so the seeds are as they were before « Tout retirer ».
        describe('given back by « Annuler »', () => {
            const storedTitles = () =>
                (
                    JSON.parse(
                        localStorage.getItem(
                            DASHBOARD_KEPT_SEEDS_STORAGE_KEY
                        ) ?? '[]'
                    ) as { title: string; viewed_at?: string }[]
                ).map((seed) => `${seed.title} ${seed.viewed_at}`);

            it('leave the seeds as they were, those they pushed out included', () => {
                const service = createService();
                service.keepAsSeeds([
                    { title: 'Old', type: 'movie', viewed_at: '2026-11-01' },
                    { title: 'Middle', type: 'movie', viewed_at: '2026-11-10' },
                    {
                        title: 'Newest',
                        type: 'series',
                        viewed_at: '2026-11-17',
                    },
                ]);
                const undo = service.keepAsSeeds([matrix]);
                expect(storedTitles()).toEqual([
                    'The Matrix 2026-11-18T01:00:00.000Z',
                    'Newest 2026-11-17',
                    'Middle 2026-11-10',
                ]);

                undo();

                expect(storedTitles()).toEqual([
                    'Newest 2026-11-17',
                    'Middle 2026-11-10',
                    'Old 2026-11-01',
                ]);
            });

            it('keep what was kept since', () => {
                const service = createService();
                const undo = service.keepAsSeeds([matrix]);
                service.keepAsSeeds([
                    {
                        title: 'Heat',
                        type: 'movie',
                        viewed_at: '2026-11-18T02:00:00.000Z',
                    },
                ]);

                undo();

                expect(storedTitles()).toEqual([
                    'Heat 2026-11-18T02:00:00.000Z',
                ]);
            });

            it('keep the copy kept before, not the newer one they gave', () => {
                const service = createService();
                service.keepAsSeeds([{ ...matrix, viewed_at: '2026-11-10' }]);
                const undo = service.keepAsSeeds([matrix]);

                undo();

                expect(storedTitles()).toEqual(['The Matrix 2026-11-10']);
            });

            it('no longer seed the rail once the history has lost them', async () => {
                const service = createService();
                await service.load();
                const undo = service.keepAsSeeds([matrix]);
                undo();
                recentVod = [];
                recentAll = [];

                await service.load();

                expect(service.items()).toEqual([]);
            });
        });
    });

    it('re-filters when a recommended title is favorited after a load', async () => {
        const service = createService();

        await service.load();
        expect(titlesOf(service)).toContain('Inception');

        favorites = [{ title: 'Inception', type: 'movie' }];
        await service.load();

        expect(titlesOf(service)).not.toContain('Inception');
    });

    it('runs a load queued while another was in flight', async () => {
        let resolveFirst!: (value: unknown) => void;
        enrichMovie.mockImplementationOnce(
            () => new Promise((resolve) => (resolveFirst = resolve))
        );
        const service = createService();

        const first = service.load();
        recentVod = [{ title: 'Heat', type: 'movie' }];
        recentAll = [...recentVod];
        const asked = service.load(); // one runs: it must queue

        resolveFirst({
            recommendations: {
                results: recTitles.map((title, i) => rec(100 + i, title)),
            },
        });
        // Both resolve only after the queued re-run completes.
        await Promise.all([first, asked]);

        expect(enrichMovie).toHaveBeenCalledTimes(2);
        expect(enrichMovie.mock.calls[1][0]).toEqual(
            expect.objectContaining({ title: 'Heat' })
        );

        // The Home left, then opened again while it runs: the page now open
        // is told that it failed, as the one left is.
        enrichMovie.mockResolvedValue(null);
        recentVod = [{ title: 'Alien', type: 'movie' }];
        await expect(
            Promise.all([service.load(), service.load()])
        ).resolves.toEqual(['failed', 'failed']);
    });

    it('recovers a previously successful input set after a hidden interlude', async () => {
        const service = createService();

        await service.load();
        expect(service.items()).toHaveLength(recTitles.length);

        // A transient below-threshold result under different inputs
        favorites = [{ title: 'Inception', type: 'movie' }];
        matchTitles.mockImplementationOnce(async (titles: string[]) =>
            titles.slice(0, 4).map((title) => match(title))
        );
        await service.load();
        expect(service.items()).toEqual([]);

        // Returning to the original inputs must reload, not hit the guard
        favorites = [];
        await service.load();
        expect(service.items()).toHaveLength(recTitles.length);
    });

    it('reloads when the TMDB language changes', async () => {
        const service = createService();

        await service.load();
        expect(enrichMovie).toHaveBeenCalledTimes(1);

        tmdbLanguage = 'ru-RU';
        await service.load();
        expect(enrichMovie).toHaveBeenCalledTimes(2);
    });

    // Hugo, 17 Nov 2026 at 20:28-20:30: with French only on, a title the
    // library holds only in another language is not "in your library", and
    // ticking or unticking the option shows at once.
    it('matches the library again when "French content only" changes', async () => {
        const service = createService();
        await service.load();
        expect(service.items()).toHaveLength(recTitles.length);
        const calls = matchTitles.mock.calls.length;

        matchTitles.mockImplementation(async (titles: string[]) =>
            titles
                .filter((title) => title !== recTitles[0])
                .map((title) => match(title))
        );
        announceContentLanguageChange();
        await service.load();

        expect(matchTitles.mock.calls.length).toBeGreaterThan(calls);
        expect(titlesOf(service)).not.toContain(recTitles[0]);
        expect(service.items()).toHaveLength(recTitles.length - 1);

        // 3.51: the same load, after the phone app kept new lists.
        const app = globalThis as { AuroraPhone?: unknown };
        const again = matchTitles.mock.calls.length;
        await service.load();
        expect(matchTitles).toHaveBeenCalledTimes(again);
        app.AuroraPhone = { tell: jest.fn() };
        window.dispatchEvent(new Event(XTREAM_CATALOG_CHANGED_EVENT));
        delete app.AuroraPhone;
        await service.load();
        expect(matchTitles.mock.calls.length).toBeGreaterThan(again);
    });

    it('picks the year-compatible row when the catalog holds several', async () => {
        // Two year-stripped rows share one key; the wrong one arrives
        // first. Collapsing before the year check would discard the right
        // one and drop the card.
        enrichMovie.mockResolvedValue({
            recommendations: {
                results: [
                    ...recTitles
                        .slice(0, 5)
                        .map((title, i) => rec(100 + i, title)),
                    rec(200, 'Dune', 2021),
                ],
            },
        });
        matchTitles.mockImplementation(async (titles: string[]) => {
            const rows: CatalogTitleMatch[] = [];
            for (const title of titles) {
                if (title === 'Dune') {
                    rows.push(
                        match(title, { trailingYear: 1984, xtreamId: 84 }),
                        match(title, { trailingYear: 2021, xtreamId: 21 })
                    );
                } else {
                    rows.push(match(title));
                }
            }
            return rows;
        });
        const service = createService();

        await service.load();

        const dune = service.items().find((item) => item.title === 'Dune');
        expect(dune).toBeDefined();
        expect(dune?.match.xtreamId).toBe(21);
    });

    it('falls back to the alias match when the localized match is year-incompatible', async () => {
        enrichMovie.mockResolvedValue({
            recommendations: {
                results: [
                    ...recTitles
                        .slice(0, 5)
                        .map((title, i) => rec(100 + i, title)),
                    {
                        ...rec(200, 'The Hunt', 2012),
                        original_title: 'Jagten',
                    },
                ],
            },
        });
        matchTitles.mockImplementation(async (titles: string[]) =>
            titles.map((title) =>
                match(title, {
                    // The localized title hits a same-named 2020 row; the
                    // original-title alias holds the correct 2012 match.
                    trailingYear: title === 'The Hunt' ? 2020 : null,
                })
            )
        );
        const service = createService();

        await service.load();

        const hunt = service.items().find((item) => item.title === 'The Hunt');
        expect(hunt).toBeDefined();
        expect(hunt?.match.queryTitle).toBe('Jagten');
    });

    it('re-runs the matching when the playlist set changes', async () => {
        const service = createService();

        await service.load();
        expect(matchTitles).toHaveBeenCalledTimes(1);

        playlists = [{ _id: 'pl-1' }, { _id: 'pl-2' }];
        await service.load();
        expect(matchTitles).toHaveBeenCalledTimes(2);
    });

    it('matches and excludes through the original-title alias', async () => {
        // App language localizes TMDB titles; the catalog and the stored
        // watch history speak the original language.
        enrichMovie.mockResolvedValue({
            recommendations: {
                results: [
                    ...recTitles
                        .slice(0, 5)
                        .map((title, i) => rec(100 + i, title)),
                    {
                        ...rec(200, 'Начало'),
                        original_title: 'Inception 2',
                    },
                    {
                        ...rec(201, 'Слышь, смотрел?'),
                        original_title: 'Dunkirk 2',
                    },
                ],
            },
        });
        matchTitles.mockImplementation(async (titles: string[]) =>
            titles
                .filter((title) => /^[A-Za-z]/.test(title))
                .map((title) => match(title))
        );
        recentAll = [...recentVod, { title: 'Dunkirk 2', type: 'movie' }];
        const service = createService();

        await service.load();

        const titles = titlesOf(service);
        // Matched via its original title, displayed localized
        expect(titles).toContain('Начало');
        // Excluded because its original title was already watched
        expect(titles).not.toContain('Слышь, смотрел?');
    });

    it('keeps the rail when a refresh cannot reach TMDB or read the library, and says it failed', async () => {
        const service = createService();

        await service.load();
        expect(service.items()).toHaveLength(recTitles.length);

        // New seed, TMDB unreachable: a failed refresh is not a verdict
        // that there is nothing to recommend.
        recentVod = [{ title: 'Heat', type: 'movie' }];
        recentAll = [...recentVod];
        enrichMovie.mockResolvedValueOnce(null);
        await expect(service.load()).resolves.toBe('failed');
        expect(service.items()).toHaveLength(recTitles.length);

        // Nor is a library that could not be read: before, it emptied the
        // rail until the next visit to the Home.
        matchTitles.mockResolvedValueOnce(null);
        const retry = service.load(true);
        expect(service.loading()).toBe(false);
        await expect(retry).resolves.toBe('failed');
        expect(service.items()).toHaveLength(recTitles.length);
        expect(service.seedTitles()).toEqual(['The Matrix']);

        await expect(service.load(true)).resolves.toBeUndefined();
        expect(service.seedTitles()).toEqual(['Heat']);
    });

    it('drops a since-favorited card even when the refresh fails', async () => {
        const service = createService();

        await service.load();
        expect(titlesOf(service)).toContain('Inception');

        favorites = [{ title: 'Inception', type: 'movie' }];
        enrichMovie.mockResolvedValue(null);
        await service.load();

        const titles = titlesOf(service);
        expect(titles).not.toContain('Inception');
        // The rest survive — the failure is not a reason to blank them
        expect(titles).toHaveLength(recTitles.length - 1);
    });

    it('rebuilds after an offline filter once the inputs are restored', async () => {
        const service = createService();

        await service.load();
        const full = service.items().length;

        // Offline, and enough cards favorited to fall under the threshold
        favorites = recTitles.slice(0, 3).map((title) => ({
            title,
            type: 'movie',
        }));
        enrichMovie.mockResolvedValue(null);
        await service.load();
        expect(service.items()).toEqual([]);

        // Un-favoriting restores the exact inputs of the successful load —
        // the saved key must not short-circuit the rebuild.
        favorites = [];
        enrichMovie.mockResolvedValue({
            recommendations: {
                results: recTitles.map((title, i) => rec(100 + i, title)),
            },
        });
        await service.load();
        expect(service.items()).toHaveLength(full);
    });

    it('keeps same-titled remakes apart through catalog matching', async () => {
        // Two seeds recommend two different films sharing a title; only
        // the 2021 one is in the library. Collapsing them before matching
        // would let the 1984 entry fail the year gate on its behalf.
        recentVod = [
            { title: 'The Matrix', type: 'movie' },
            { title: 'Blade Runner', type: 'movie' },
        ];
        recentAll = [...recentVod];
        enrichMovie.mockImplementation(async (query: { title: string }) => ({
            recommendations: {
                results:
                    query.title === 'The Matrix'
                        ? [
                              // The unplayable cut is interleaved FIRST —
                              // that is the order in which collapsing by
                              // title loses the playable one.
                              rec(300, 'Dune', 1984),
                              ...recTitles
                                  .slice(0, 5)
                                  .map((t, i) => rec(100 + i, t)),
                          ]
                        : [rec(301, 'Dune', 2021)],
            },
        }));
        matchTitles.mockImplementation(async (titles: string[]) => {
            const rows: CatalogTitleMatch[] = [];
            for (const title of titles) {
                // The library holds only the 2021 cut
                rows.push(
                    title === 'Dune'
                        ? match(title, { trailingYear: 2021, xtreamId: 21 })
                        : match(title)
                );
            }
            return rows;
        });
        const service = createService();

        await service.load();

        const dune = service.items().filter((item) => item.title === 'Dune');
        expect(dune).toHaveLength(1);
        expect(dune[0].year).toBe(2021);
    });

    it('does not exclude a remake whose year disagrees with the watched one', async () => {
        // A Stalker row states its release year, so a watched 1954
        // "Godzilla" must not swallow the 2014 one.
        enrichMovie.mockResolvedValue({
            recommendations: {
                results: [
                    ...recTitles
                        .slice(0, 5)
                        .map((title, i) => rec(100 + i, title)),
                    rec(200, 'Godzilla', 2014),
                ],
            },
        });
        recentAll = [
            ...recentVod,
            {
                title: 'Godzilla',
                type: 'movie',
                stalker_item: {
                    id: '9',
                    category_id: 'vod',
                    info: { name: 'Godzilla', releasedate: '1954-11-03' },
                },
            } as ActivityStub,
        ];
        const service = createService();

        await service.load();

        expect(titlesOf(service)).toContain('Godzilla');
    });

    it('ignores a release date the TMDB merge supplied when excluding', async () => {
        // The portal sent no date, so the stored one is the year of
        // whatever TMDB matched. It must not gate the exact tier, or a
        // namesake match would keep the watched title on the rail.
        enrichMovie.mockResolvedValue({
            recommendations: {
                results: [
                    ...recTitles
                        .slice(0, 5)
                        .map((title, i) => rec(100 + i, title)),
                    rec(200, 'Quarry Lights', 2014),
                ],
            },
        });
        recentAll = [
            ...recentVod,
            {
                title: 'Quarry Lights',
                type: 'movie',
                stalker_item: {
                    id: '9',
                    category_id: 'vod',
                    info: {
                        name: 'Quarry Lights',
                        releasedate: '1954-11-03',
                        tmdb_supplied_release_date: true,
                    },
                },
            } as ActivityStub,
        ];
        const service = createService();

        await service.load();

        expect(titlesOf(service)).not.toContain('Quarry Lights');
    });

    it('excludes a watched title whose name ends in a year', async () => {
        // "Blade Runner 2049" is a 2017 film; the 2049 belongs to the
        // NAME, so it must not be read as a release year and used to
        // reject the very title the user just watched.
        enrichMovie.mockResolvedValue({
            recommendations: {
                results: [
                    ...recTitles
                        .slice(0, 5)
                        .map((title, i) => rec(100 + i, title)),
                    rec(200, 'Blade Runner 2049', 2017),
                ],
            },
        });
        recentAll = [
            ...recentVod,
            { title: 'Blade Runner 2049', type: 'movie' },
        ];
        const service = createService();

        await service.load();

        expect(titlesOf(service)).not.toContain('Blade Runner 2049');
    });

    it('drops a card whose playlist was deleted while offline', async () => {
        const service = createService();

        await service.load();
        expect(service.items().length).toBeGreaterThan(0);

        // Playlist gone AND TMDB unreachable — the only path that reaches
        // the retained cards without rebuilding them.
        playlists = [];
        enrichMovie.mockResolvedValue(null);
        await service.load();

        expect(service.items()).toEqual([]);
    });

    // 3B-SUPPR-COMPTE-RAILS (Hugo, 3 Dec 2026 at 21:36: « fait le truc pas
    // fait »): with two accounts, deleting one left its cards on the rail.
    it('takes the cards of an account being deleted off at once, and keeps a title found in another one', async () => {
        playlists = [{ _id: 'pl-1' }, { _id: 'pl-2' }];
        const alsoInOther = recTitles.slice(0, 5);
        matchTitles.mockImplementation(async (titles: string[]) =>
            titles
                .map((title) => match(title))
                .concat(
                    titles
                        .filter((title) => alsoInOther.includes(title))
                        .map((title) =>
                            match(title, {
                                playlistId: 'pl-2',
                                playlistName: 'Other Portal',
                                xtreamId: 1000 + rowIdFor(title),
                            })
                        )
                )
        );
        const service = createService();
        await service.load();
        expect(service.items()).toHaveLength(recTitles.length);

        gone.set(new Set(['pl-1']));
        const left = service.items();
        expect(left.map((item) => item.title).sort()).toEqual(
            [...alsoInOther].sort()
        );
        expect(left.map((item) => item.match.playlistId)).toEqual(
            alsoInOther.map(() => 'pl-2')
        );

        // Undo: the account and its cards are back.
        gone.set(new Set());
        expect(service.items()).toHaveLength(recTitles.length);
    });

    // 3R-ACCUEIL-TMDB-TITRE-MASQUE-F3: C77 A took a title hidden by hand
    // off the new additions and the showcase only; this rail showed it again.
    it('takes a title hidden by hand off at once, and gives it back when shown again', async () => {
        matchTitles.mockImplementation(async (titles: string[]) =>
            titles.map((title) =>
                match(title, { catalogTitle: `FR - ${title} (2010)` })
            )
        );
        const service = createService();
        await service.load();
        const titles = () => titlesOf(service);
        expect(titles()).toEqual(recTitles);

        hidden.set(
            hiddenTitleKeysOf([{ type: 'vod', name: 'FR - Tenet (2010)' }])
        );
        expect(titles()).toEqual(
            recTitles.filter((title) => title !== 'Tenet')
        );

        hidden.set(hiddenTitleKeysOf([]));
        expect(titles()).toEqual(recTitles);
    });

    it('still excludes a watched title whose year is unknown', async () => {
        recentAll = [...recentVod, { title: 'Inception', type: 'movie' }];
        const service = createService();

        await service.load();

        expect(titlesOf(service)).not.toContain('Inception');
    });

    it('retries while any seed is still unresolved', async () => {
        // Two seeds, one transiently failing: the resolved one alone
        // fills the rail, but latching would drop the other seed's
        // recommendations for the rest of the session.
        recentVod = [
            { title: 'The Matrix', type: 'movie' },
            { title: 'Blade Runner', type: 'movie' },
        ];
        recentAll = [...recentVod];
        enrichMovie.mockImplementation(async (query: { title: string }) =>
            query.title === 'The Matrix'
                ? {
                      recommendations: {
                          results: recTitles.map((t, i) => rec(100 + i, t)),
                      },
                  }
                : null
        );
        const service = createService();

        await service.load();
        expect(service.items()).toHaveLength(recTitles.length);
        const callsAfterFirst = enrichMovie.mock.calls.length;

        await service.load();
        expect(enrichMovie.mock.calls.length).toBeGreaterThan(callsAfterFirst);

        // Too few cards without its answer: no verdict, the open Home asks
        // again.
        matchTitles.mockImplementationOnce(async (titles: string[]) =>
            titles.slice(0, 4).map((title) => match(title))
        );
        await expect(service.load()).resolves.toBe('failed');
    });

    it('retries on the next visit when no seed resolved', async () => {
        enrichMovie.mockResolvedValue(null);
        const service = createService();

        await service.load();
        expect(service.items()).toEqual([]);

        enrichMovie.mockResolvedValue({
            recommendations: {
                results: recTitles.map((title, i) => rec(100 + i, title)),
            },
        });
        await service.load();
        expect(service.items()).toHaveLength(recTitles.length);
    });

    it('interleaves seeds and deduplicates shared recommendations', async () => {
        recentVod = [
            { title: 'The Matrix', type: 'movie' },
            { title: 'Blade Runner', type: 'movie' },
        ];
        recentAll = [...recentVod];
        enrichMovie.mockImplementation(async (query: { title: string }) => ({
            recommendations: {
                results:
                    query.title === 'The Matrix'
                        ? recTitles.slice(0, 4).map((t, i) => rec(100 + i, t))
                        : [
                              // Shared with the first seed — must appear once
                              rec(100, 'Inception'),
                              rec(300, 'Ghost in the Shell'),
                              rec(301, 'Akira'),
                          ],
            },
        }));
        const service = createService();

        await service.load();

        const titles = titlesOf(service);
        expect(titles.filter((title) => title === 'Inception')).toHaveLength(1);
        // Round-robin: the second seed's first unique pick lands before the
        // first seed's tail.
        expect(titles.indexOf('Ghost in the Shell')).toBeLessThan(
            titles.indexOf('Dunkirk')
        );
        expect(service.seedTitles()).toEqual(['The Matrix', 'Blade Runner']);
    });

    it('reports only the seeds that contributed visible items', async () => {
        recentVod = [
            { title: 'The Matrix', type: 'movie' },
            { title: 'Blade Runner', type: 'movie' },
        ];
        recentAll = [...recentVod];
        enrichMovie.mockImplementation(async (query: { title: string }) => ({
            recommendations: {
                results:
                    query.title === 'The Matrix'
                        ? recTitles.map((t, i) => rec(100 + i, t))
                        : [],
            },
        }));
        const service = createService();

        await service.load();

        expect(service.seedTitles()).toEqual(['The Matrix']);
    });

    it('derives the seed heading from the seeds that contribute a card', async () => {
        recentVod = [
            { title: 'The Matrix', type: 'movie' },
            { title: 'Blade Runner', type: 'movie' },
        ];
        recentAll = [...recentVod];
        const second = ['Akira', 'Ghost in the Shell', 'Paprika'];
        enrichMovie.mockImplementation(async (query: { title: string }) => ({
            recommendations: {
                results:
                    query.title === 'The Matrix'
                        ? recTitles.map((t, i) => rec(100 + i, t))
                        : second.map((t, i) => rec(300 + i, t)),
            },
        }));
        const service = createService();
        await service.load();

        // Both seeds contribute cards, so both head the rail.
        expect(service.seedTitles()).toEqual(['The Matrix', 'Blade Runner']);
    });
});
