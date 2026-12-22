import { computed, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
    cardTitleTranslation,
    titleDisplay,
    type TmdbCardTitleCandidate,
} from '@iptvnator/shared/interfaces';
import { TmdbApiError } from '@iptvnator/shared/tmdb';
import { TmdbApiService } from './tmdb-api.service';
import { TmdbCacheService } from './tmdb-cache.service';
import {
    TMDB_CARD_POSTER_BASE,
    TmdbCardPostersService,
    TmdbCardTitlesService,
} from './tmdb-card-titles.service';
import { TmdbRuntimeService } from './tmdb-runtime.service';
import { TmdbMatchService, type TmdbMatchIdentity } from './tmdb-match.service';
import { tmdbMatchTitleKey } from './tmdb-title-choice';

// C144 a (Hugo, 25 Nov 2026 at 16:01: « tout les trucs dans RÉCEMMENT AJOUTER
// [FR] vont avec les titres francais » ; 16:22: « C144A »): the cards wear
// TMDB's French names, learnt in the background, one request at a time.
describe('TmdbCardTitlesService', () => {
    const ODYSSEY = 'FR - The Odyssey (2026)';
    const enabled = signal(true);
    const language = signal('fr-FR');
    const clears = signal(0);
    let batches: TmdbCardTitleCandidate[][];
    let bridge: {
        dbGetTmdbCardTitles: jest.Mock;
        dbGetTmdbCardTitleCandidates: jest.Mock;
        dbSetTmdbCardTitles: jest.Mock;
        tmdbCardTitlesStartMs?: unknown;
        onTmdbCardTitlesKick: jest.Mock;
        dbGetTmdbCardPosters?: jest.Mock;
        dbGetTmdbCardTitlesUnnamed?: jest.Mock;
    };
    /** The main's « an import just ended », as the preload hands it on. */
    let kick: (() => void) | null;
    let leaveKicks: jest.Mock;
    let searchMovie: jest.Mock;
    let searchTv: jest.Mock;
    let getMovieSummary: jest.Mock;
    let getTvAiring: jest.Mock;

    const odysseyFound = [
        {
            id: 11,
            title: "L'Odyssée",
            original_title: 'The Odyssey',
            release_date: '2026-07-17',
        },
    ];

    function setUp(): TmdbCardTitlesService {
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: TmdbRuntimeService,
                    useValue: {
                        isEnabled: () => enabled(),
                        language: () => language(),
                        apiKey: () => 'key',
                    },
                },
                {
                    provide: TmdbApiService,
                    useValue: {
                        searchMovie,
                        searchTv,
                        getMovieSummary,
                        getTvAiring,
                    },
                },
                { provide: TmdbCacheService, useValue: { clears } },
            ],
        });
        return TestBed.inject(TmdbCardTitlesService);
    }

    /** Runs the fake clock until the promise settles (the pauses between requests). */
    async function settle<T>(promise: Promise<T>): Promise<T> {
        let done = false;
        let value: T | undefined;
        void promise.then((result) => {
            done = true;
            value = result;
        });
        for (let step = 0; step < 500 && !done; step++) {
            await jest.advanceTimersByTimeAsync(1_000);
        }
        expect(done).toBe(true);
        return value as T;
    }

    beforeEach(() => {
        jest.useFakeTimers();
        enabled.set(true);
        language.set('fr-FR');
        clears.set(0);
        batches = [];
        kick = null;
        leaveKicks = jest.fn();
        searchMovie = jest.fn(async (query: string) =>
            query === 'The Odyssey' ? odysseyFound : []
        );
        searchTv = jest.fn(async (query: string) =>
            query === 'The Bear'
                ? [
                      {
                          id: 136315,
                          name: 'The Bear : Sur le grill',
                          original_name: 'The Bear',
                          first_air_date: '2022-06-23',
                      },
                  ]
                : []
        );
        getMovieSummary = jest.fn();
        getTvAiring = jest.fn();
        bridge = {
            dbGetTmdbCardTitles: jest
                .fn()
                .mockResolvedValue([['FR - Up (2009)', 'Là-haut']]),
            dbGetTmdbCardTitleCandidates: jest.fn(
                async () => batches.shift() ?? []
            ),
            dbSetTmdbCardTitles: jest.fn(
                async (_language: string, verdicts: unknown[]) => ({
                    success: true,
                    saved: verdicts.length,
                })
            ),
            tmdbCardTitlesStartMs: 60_000,
            onTmdbCardTitlesKick: jest.fn((callback: () => void) => {
                kick = callback;
                return leaveKicks;
            }),
        };
        (window as unknown as { electron: unknown }).electron = bridge;
    });

    afterEach(() => {
        TestBed.resetTestingModule();
        delete (window as unknown as { electron?: unknown }).electron;
        jest.useRealTimers();
    });

    it('wears the names already learnt, in French with TMDB on only', async () => {
        const service = setUp();
        service.start();
        await jest.advanceTimersByTimeAsync(0);
        expect(cardTitleTranslation('FR - Up (2009)')).toBe('Là-haut');
        expect(titleDisplay('FR - Up (2009)', null).cardName).toBe(
            'Là-haut (2009)'
        );
        language.set('en-US');
        expect(cardTitleTranslation('FR - Up (2009)')).toBeNull();
        language.set('fr-FR');
        enabled.set(false);
        expect(cardTitleTranslation('FR - Up (2009)')).toBeNull();
    });

    it('waits a minute before asking TMDB, then asks every hour', async () => {
        const service = setUp();
        service.start();
        await jest.advanceTimersByTimeAsync(59_000);
        expect(bridge.dbGetTmdbCardTitleCandidates).not.toHaveBeenCalled();
        await jest.advanceTimersByTimeAsync(1_000);
        expect(bridge.dbGetTmdbCardTitleCandidates).toHaveBeenCalledTimes(1);
        await jest.advanceTimersByTimeAsync(60 * 60 * 1000);
        expect(bridge.dbGetTmdbCardTitleCandidates).toHaveBeenCalledTimes(2);
    });

    it('asks soon when TMDB or French is switched on after the first minute', async () => {
        language.set('en-US');
        const service = setUp();
        TestBed.tick();
        service.start();
        // In English during the first minute: nothing asked, and no hurry
        // before the minute is over.
        language.set('fr-FR');
        TestBed.tick();
        language.set('en-US');
        TestBed.tick();
        await jest.advanceTimersByTimeAsync(60_000);
        expect(bridge.dbGetTmdbCardTitleCandidates).not.toHaveBeenCalled();

        language.set('fr-FR');
        TestBed.tick();
        await jest.advanceTimersByTimeAsync(2_000);
        expect(bridge.dbGetTmdbCardTitleCandidates).toHaveBeenCalledTimes(1);

        enabled.set(false);
        TestBed.tick();
        enabled.set(true);
        TestBed.tick();
        await jest.advanceTimersByTimeAsync(2_000);
        expect(bridge.dbGetTmdbCardTitleCandidates).toHaveBeenCalledTimes(2);
        // Still on: no new pass before the hour.
        TestBed.tick();
        await jest.advanceTimersByTimeAsync(60_000);
        expect(bridge.dbGetTmdbCardTitleCandidates).toHaveBeenCalledTimes(2);
    });

    it('names each card as its verdict arrives, and a computed name follows', async () => {
        const service = setUp();
        service.start();
        await jest.advanceTimersByTimeAsync(0);
        const shown = computed(() => titleDisplay(ODYSSEY, null).cardName);
        expect(shown()).toBe('The Odyssey (2026)');

        batches = [
            [
                { title: ODYSSEY, type: 'movie' },
                { title: 'The Bear', type: 'series' },
                { title: 'FR - Inconnu (2020)', type: 'movie' },
            ],
        ];
        const tally = await settle(service.pass());

        expect(tally).toEqual({ asked: 3, named: 2 });
        expect(shown()).toBe("L'Odyssée (2026)");
        expect(cardTitleTranslation('The Bear')).toBe(
            'The Bear : Sur le grill'
        );
        // One TMDB request at a time, in French, the year left to the matcher.
        expect(searchMovie).toHaveBeenCalledWith(
            'The Odyssey',
            null,
            'fr-FR',
            'key'
        );
        expect(bridge.dbSetTmdbCardTitles).toHaveBeenCalledWith('fr-FR', [
            {
                title: ODYSSEY,
                type: 'movie',
                tmdbId: 11,
                name: "L'Odyssée",
                poster: null,
            },
            {
                title: 'The Bear',
                type: 'series',
                tmdbId: 136315,
                name: 'The Bear : Sur le grill',
                poster: null,
            },
            {
                title: 'FR - Inconnu (2020)',
                type: 'movie',
                tmdbId: null,
                name: null,
            },
        ]);
        // Asked again until the worker has nothing left.
        expect(bridge.dbGetTmdbCardTitleCandidates).toHaveBeenCalledTimes(2);
    });

    // S2-17 (Hugo, 28 Nov 2026 at 21:36): three 2026 « The Odyssey » on TMDB.
    it("parts the year's namesakes by the provider's poster, and never writes that poster", async () => {
        const namesakes = (title: string) => [
            {
                id: 11,
                title,
                original_title: title,
                release_date: '2026-07-17',
                poster_path: '/nolan.jpg',
            },
            {
                id: 1698863,
                title,
                original_title: title,
                release_date: '2026-07-03',
                poster_path: '/b0z3.jpg',
            },
        ];
        searchMovie.mockImplementation(async (query: string) =>
            query === 'The Odyssey' || query === 'Twins' ? namesakes(query) : []
        );
        const service = setUp();
        batches = [
            [
                {
                    title: ODYSSEY,
                    type: 'movie',
                    providerPoster:
                        'https://image.tmdb.org/t/p/w600_and_h900_bestv2/nolan.jpg',
                },
                { title: 'FR - Twins (2026)', type: 'movie' },
            ],
        ];
        await settle(service.pass());

        const written = bridge.dbSetTmdbCardTitles.mock.calls[0][1];
        // The provider's words again: the match kept, the card's own name too.
        expect(written[0]).toStrictEqual({
            title: ODYSSEY,
            type: 'movie',
            tmdbId: 11,
            name: null,
            poster: '/nolan.jpg',
        });
        // No poster of its own: the tie stays a miss, never a guess.
        expect(written[1]).toEqual({
            title: 'FR - Twins (2026)',
            type: 'movie',
            tmdbId: null,
            name: null,
        });
        for (const verdict of written) {
            expect(verdict).not.toHaveProperty('providerPoster');
        }
    });

    it('writes every 25 verdicts, so the cards rename as the pass goes', async () => {
        const service = setUp();
        batches = [
            Array.from({ length: 30 }, (_, index) => ({
                title: `FR - Synthetic ${index} (2020)`,
                type: 'movie' as const,
            })),
        ];
        await settle(service.pass());
        expect(
            bridge.dbSetTmdbCardTitles.mock.calls.map(
                ([, verdicts]) => (verdicts as unknown[]).length
            )
        ).toEqual([25, 5]);
    });

    it('stops at a refused key (401), and keeps what it learnt', async () => {
        const service = setUp();
        searchMovie.mockImplementation(async (query: string) => {
            if (query === 'Second') throw new TmdbApiError(401, 'Unauthorized');
            return query === 'The Odyssey' ? odysseyFound : [];
        });
        batches = [
            [
                { title: ODYSSEY, type: 'movie' },
                { title: 'FR - Second (2020)', type: 'movie' },
                { title: 'FR - Third (2020)', type: 'movie' },
            ],
            [{ title: 'FR - Fourth (2020)', type: 'movie' }],
        ];
        const tally = await settle(service.pass());
        expect(tally).toEqual({ asked: 1, named: 1 });
        expect(searchMovie).not.toHaveBeenCalledWith(
            'Third',
            null,
            'fr-FR',
            'key'
        );
        expect(bridge.dbGetTmdbCardTitleCandidates).toHaveBeenCalledTimes(1);
        expect(bridge.dbSetTmdbCardTitles).toHaveBeenCalledTimes(1);
    });

    it('stops after 5 failures in a row, without writing a verdict for them', async () => {
        const service = setUp();
        searchMovie.mockRejectedValue(new TmdbApiError(503, 'Unavailable'));
        batches = [
            Array.from({ length: 8 }, (_, index) => ({
                title: `FR - Down ${index} (2020)`,
                type: 'movie' as const,
            })),
        ];
        const tally = await settle(service.pass());
        expect(tally).toEqual({ asked: 0, named: 0 });
        expect(searchMovie).toHaveBeenCalledTimes(5);
        expect(bridge.dbSetTmdbCardTitles).not.toHaveBeenCalled();
    });

    it('waits on a 429 and goes on', async () => {
        const service = setUp();
        let refused = false;
        searchMovie.mockImplementation(async (query: string) => {
            if (query === 'The Odyssey' && !refused) {
                refused = true;
                throw new TmdbApiError(429, 'Too Many Requests');
            }
            return query === 'The Odyssey' ? odysseyFound : [];
        });
        batches = [
            [
                { title: ODYSSEY, type: 'movie' },
                { title: 'FR - Next (2020)', type: 'movie' },
            ],
        ];
        const pass = service.pass();
        await jest.advanceTimersByTimeAsync(9_000);
        expect(searchMovie).toHaveBeenCalledTimes(1);
        await settle(pass);
        // The refused title is asked again by the next pass (no verdict written).
        expect(bridge.dbSetTmdbCardTitles).toHaveBeenCalledWith('fr-FR', [
            {
                title: 'FR - Next (2020)',
                type: 'movie',
                tmdbId: null,
                name: null,
            },
        ]);
    });

    it('asks nothing in English, with TMDB off, or twice at once', async () => {
        const service = setUp();
        batches = [[{ title: ODYSSEY, type: 'movie' }]];
        language.set('en-US');
        await settle(service.pass());
        enabled.set(false);
        language.set('fr-FR');
        await settle(service.pass());
        expect(bridge.dbGetTmdbCardTitleCandidates).not.toHaveBeenCalled();

        enabled.set(true);
        const first = service.pass();
        const second = await service.pass();
        expect(second).toEqual({ asked: 0, named: 0 });
        await settle(first);
        expect(searchMovie).toHaveBeenCalledTimes(1);
    });

    it('forgets every name when the TMDB cache is cleared', async () => {
        const service = setUp();
        service.start();
        await jest.advanceTimersByTimeAsync(0);
        TestBed.tick();
        expect(cardTitleTranslation('FR - Up (2009)')).toBe('Là-haut');
        clears.set(1);
        TestBed.tick();
        expect(cardTitleTranslation('FR - Up (2009)')).toBeNull();
        expect(service.names().size).toBe(0);
    });

    it('asks 10 s after an import ends, once the first minute is over', async () => {
        const service = setUp();
        TestBed.tick();
        service.start();
        await jest.advanceTimersByTimeAsync(0);
        expect(kick).not.toBeNull();
        // Before the first pass: it will see the import anyway.
        kick!();
        await jest.advanceTimersByTimeAsync(59_000);
        expect(bridge.dbGetTmdbCardTitleCandidates).not.toHaveBeenCalled();
        await jest.advanceTimersByTimeAsync(1_000);
        expect(bridge.dbGetTmdbCardTitleCandidates).toHaveBeenCalledTimes(1);

        // Films, then series: one pass, 10 s after the last.
        kick!();
        await jest.advanceTimersByTimeAsync(5_000);
        kick!();
        await jest.advanceTimersByTimeAsync(9_000);
        expect(bridge.dbGetTmdbCardTitleCandidates).toHaveBeenCalledTimes(1);
        await jest.advanceTimersByTimeAsync(1_000);
        expect(bridge.dbGetTmdbCardTitleCandidates).toHaveBeenCalledTimes(2);

        // In English, an import asks nothing.
        language.set('en-US');
        kick!();
        await jest.advanceTimersByTimeAsync(20_000);
        expect(bridge.dbGetTmdbCardTitleCandidates).toHaveBeenCalledTimes(2);

        TestBed.resetTestingModule();
        expect(leaveKicks).toHaveBeenCalledTimes(1);
    });

    it('asks nothing in the Electron e2e runs (-1), and still wears the names learnt', async () => {
        bridge.tmdbCardTitlesStartMs = -1;
        const service = setUp();
        TestBed.tick();
        service.start();
        await jest.advanceTimersByTimeAsync(0);
        expect(cardTitleTranslation('FR - Up (2009)')).toBe('Là-haut');
        expect(bridge.onTmdbCardTitlesKick).not.toHaveBeenCalled();
        enabled.set(false);
        TestBed.tick();
        enabled.set(true);
        TestBed.tick();
        await jest.advanceTimersByTimeAsync(2 * 60 * 60 * 1000);
        expect(bridge.dbGetTmdbCardTitleCandidates).not.toHaveBeenCalled();
    });

    it.each([
        ['no delay (an older main)', undefined],
        ['a delay that is no number', 'soon'],
        ['a delay that is not finite', Number.NaN],
    ])(
        'waits its minute when the preload hands %s (R3)',
        async (_label, given) => {
            bridge.tmdbCardTitlesStartMs = given;
            const service = setUp();
            service.start();
            await jest.advanceTimersByTimeAsync(59_000);
            expect(bridge.dbGetTmdbCardTitleCandidates).not.toHaveBeenCalled();
            await jest.advanceTimersByTimeAsync(1_000);
            expect(bridge.dbGetTmdbCardTitleCandidates).toHaveBeenCalledTimes(
                1
            );
        }
    );

    it('does nothing outside the desktop app', async () => {
        delete (window as unknown as { electron?: unknown }).electron;
        const service = setUp();
        service.start();
        await jest.advanceTimersByTimeAsync(120_000);
        expect(cardTitleTranslation('FR - Up (2009)')).toBeNull();
        await expect(service.pass()).resolves.toEqual({ asked: 0, named: 0 });
    });

    it('takes its names off the cards when the app goes', async () => {
        const service = setUp();
        service.start();
        await jest.advanceTimersByTimeAsync(0);
        expect(cardTitleTranslation('FR - Up (2009)')).toBe('Là-haut');
        TestBed.resetTestingModule();
        expect(cardTitleTranslation('FR - Up (2009)')).toBeNull();
        await jest.advanceTimersByTimeAsync(120_000);
        expect(bridge.dbGetTmdbCardTitleCandidates).not.toHaveBeenCalled();
        void service;
    });

    // C161 c (Hugo, 28 Nov 2026 at 01:30: « 161 C »): the pass keeps the
    // poster of each confident match, and lends the cards left on their
    // letters what it knows.
    describe('the posters of the cards left on their letters (C161 c)', () => {
        const NEMO = {
            title: 'FR - Le Monde de Nemo (2003)',
            type: 'movie' as const,
        };
        const BEAR = { title: 'The Bear', type: 'series' as const };
        const NEVER = {
            title: 'FR - Jamais vu (2020)',
            type: 'movie' as const,
        };
        let posterAnswers: Record<string, unknown>;

        beforeEach(() => {
            posterAnswers = {
                [NEMO.title]: { path: '/nemo.jpg', askId: null, judged: true },
                [BEAR.title]: { path: null, askId: 136315, judged: true },
                [NEVER.title]: { path: null, askId: null, judged: false },
            };
            Object.assign(bridge, {
                dbGetTmdbCardPosters: jest.fn(
                    async (
                        _language: string,
                        titles: TmdbCardTitleCandidate[]
                    ) => titles.map((title) => posterAnswers[title.title])
                ),
            });
            getTvAiring.mockResolvedValue({
                id: 136315,
                name: 'The Bear : Sur le grill',
                poster_path: '/bear.jpg',
            });
        });

        const posterOf = (title: TmdbCardTitleCandidate) =>
            TestBed.inject(TmdbCardPostersService).posterOf(
                title.title,
                title.type
            );

        it('keeps the poster of a confident match beside its name', async () => {
            const service = setUp();
            searchMovie.mockResolvedValue([
                { ...odysseyFound[0], poster_path: '/odyssey.jpg' },
            ]);
            batches = [[{ title: ODYSSEY, type: 'movie' }]];
            await settle(service.pass());
            expect(bridge.dbSetTmdbCardTitles).toHaveBeenCalledWith('fr-FR', [
                {
                    title: ODYSSEY,
                    type: 'movie',
                    tmdbId: 11,
                    name: "L'Odyssée",
                    poster: '/odyssey.jpg',
                },
            ]);
        });

        it('tells the cards the posters the database holds, and asks TMDB once by number for a title matched before', async () => {
            const service = setUp();
            service.start();
            await jest.advanceTimersByTimeAsync(0);
            expect(posterOf(NEMO)).toBeUndefined();
            expect(posterOf(BEAR)).toBeUndefined();
            expect(posterOf(NEVER)).toBeUndefined();
            await settle(Promise.resolve());
            await jest.advanceTimersByTimeAsync(1_000);

            expect(bridge.dbGetTmdbCardPosters).toHaveBeenCalledTimes(1);
            expect(bridge.dbGetTmdbCardPosters).toHaveBeenCalledWith('fr-FR', [
                NEMO,
                BEAR,
                NEVER,
            ]);
            expect(posterOf(NEMO)).toBe(`${TMDB_CARD_POSTER_BASE}/nemo.jpg`);
            // By its number, in French: no search, its name kept beside it.
            expect(getTvAiring).toHaveBeenCalledTimes(1);
            expect(getTvAiring).toHaveBeenCalledWith(136315, 'fr-FR', 'key');
            expect(searchTv).not.toHaveBeenCalled();
            expect(posterOf(BEAR)).toBe(`${TMDB_CARD_POSTER_BASE}/bear.jpg`);
            expect(bridge.dbSetTmdbCardTitles).toHaveBeenCalledWith('fr-FR', [
                {
                    ...BEAR,
                    tmdbId: 136315,
                    name: 'The Bear : Sur le grill',
                    poster: '/bear.jpg',
                },
            ]);
            expect(cardTitleTranslation('The Bear')).toBe(
                'The Bear : Sur le grill'
            );
            // Never judged: it waits for the pass, without a request.
            expect(posterOf(NEVER)).toBeUndefined();
            expect(searchMovie).not.toHaveBeenCalled();
            // Asked once this session.
            await jest.advanceTimersByTimeAsync(1_000);
            expect(bridge.dbGetTmdbCardPosters).toHaveBeenCalledTimes(1);
        });

        it('takes a number TMDB no longer knows (404) as a miss', async () => {
            getTvAiring.mockRejectedValue(new TmdbApiError(404, 'Not Found'));
            const service = setUp();
            service.start();
            await jest.advanceTimersByTimeAsync(0);
            posterOf(BEAR);
            // The worker's answer, TMDB's, then the pause before the write: two
            // turns of the clock, as above — one ends before the pause is set.
            await settle(Promise.resolve());
            await jest.advanceTimersByTimeAsync(1_000);
            expect(getTvAiring).toHaveBeenCalledTimes(1);
            expect(posterOf(BEAR)).toBeUndefined();
            expect(bridge.dbSetTmdbCardTitles).toHaveBeenCalledWith('fr-FR', [
                { ...BEAR, tmdbId: null, name: null },
            ]);
        });

        it.each([
            [401, 'Unauthorized'],
            [500, 'Internal Server Error'],
        ])(
            'writes nothing when TMDB answers %i, for a later session to ask again',
            async (status, message) => {
                getTvAiring.mockRejectedValue(
                    new TmdbApiError(status, message)
                );
                const service = setUp();
                service.start();
                await jest.advanceTimersByTimeAsync(0);
                posterOf(BEAR);
                await settle(Promise.resolve());
                await jest.advanceTimersByTimeAsync(1_000);
                expect(getTvAiring).toHaveBeenCalledTimes(1);
                expect(posterOf(BEAR)).toBeUndefined();
                expect(bridge.dbSetTmdbCardTitles).not.toHaveBeenCalled();
            }
        );

        it('lends nothing with TMDB off, and forgets them when the TMDB cache is cleared', async () => {
            const service = setUp();
            service.start();
            await jest.advanceTimersByTimeAsync(0);
            enabled.set(false);
            expect(posterOf(NEMO)).toBeUndefined();
            await jest.advanceTimersByTimeAsync(1_000);
            expect(bridge.dbGetTmdbCardPosters).not.toHaveBeenCalled();
            enabled.set(true);
            posterOf(NEMO);
            await jest.advanceTimersByTimeAsync(1_000);
            expect(posterOf(NEMO)).toBe(`${TMDB_CARD_POSTER_BASE}/nemo.jpg`);
            clears.set(1);
            TestBed.tick();
            expect(posterOf(NEMO)).toBeUndefined();
        });

        it('a card waiting on the pass takes its poster from the verdict written', async () => {
            const service = setUp();
            service.start();
            await jest.advanceTimersByTimeAsync(0);
            const waiting = { title: ODYSSEY, type: 'movie' as const };
            posterAnswers[ODYSSEY] = { path: null, askId: null, judged: false };
            posterOf(waiting);
            await jest.advanceTimersByTimeAsync(1_000);
            expect(posterOf(waiting)).toBeUndefined();
            searchMovie.mockResolvedValue([
                { ...odysseyFound[0], poster_path: '/odyssey.jpg' },
            ]);
            batches = [[waiting]];
            await settle(service.pass());
            expect(posterOf(waiting)).toBe(
                `${TMDB_CARD_POSTER_BASE}/odyssey.jpg`
            );
        });

        it('lends nothing to the cards under an older main without the call', async () => {
            delete (bridge as { dbGetTmdbCardPosters?: unknown })
                .dbGetTmdbCardPosters;
            const service = setUp();
            service.start();
            await jest.advanceTimersByTimeAsync(0);
            expect(posterOf(NEMO)).toBeUndefined();
            await jest.advanceTimersByTimeAsync(1_000);
            expect(posterOf(NEMO)).toBeUndefined();
        });
    });

    // C204 d (C312 b; Hugo, C260 1: « son choix gardé, la carte et la fiche
    // suivent »): the card wears the name of the TMDB entry chosen on a sheet.
    describe('a sheet choice (C204 d)', () => {
        const MULTI = 'The Odyssey [MULTI] (2026)';
        const sheet: TmdbMatchIdentity = {
            provider: 'xtream',
            playlistId: 'source-a',
            mediaType: 'movie',
            itemId: '7',
            title: ODYSSEY,
        };
        const chosen = {
            mode: 'manual' as const,
            tmdbId: 1033462,
            title: "L'Odyssée",
        };

        beforeEach(() => {
            localStorage.clear();
            getMovieSummary.mockImplementation(async (id: number) => ({
                id,
                title: id === chosen.tmdbId ? "L'Odyssée (Nolan)" : 'Un autre',
                poster_path: '/nolan.jpg',
            }));
            bridge.dbGetTmdbCardTitles.mockResolvedValue([
                ['FR - Up (2009)', 'Là-haut'],
                [MULTI, "L'Odyssée"],
            ]);
        });
        afterEach(() => localStorage.clear());

        it('the pass names a chosen title by its number, never by a search', async () => {
            localStorage.setItem(
                tmdbMatchTitleKey('movie', ODYSSEY) as string,
                JSON.stringify(chosen)
            );
            const service = setUp();
            service.start();
            await jest.advanceTimersByTimeAsync(0);
            batches = [[{ title: ODYSSEY, type: 'movie' }]];
            await settle(service.pass());
            expect(searchMovie).not.toHaveBeenCalled();
            expect(getMovieSummary).toHaveBeenCalledWith(
                chosen.tmdbId,
                'fr-FR',
                'key'
            );
            expect(cardTitleTranslation(ODYSSEY)).toBe("L'Odyssée (Nolan)");
        });

        it('« Données du fournisseur » keeps the provider name, asking nothing', async () => {
            localStorage.setItem(
                tmdbMatchTitleKey('movie', ODYSSEY) as string,
                JSON.stringify({ mode: 'provider' })
            );
            const service = setUp();
            service.start();
            await jest.advanceTimersByTimeAsync(0);
            batches = [[{ title: ODYSSEY, type: 'movie' }]];
            const tally = await settle(service.pass());
            expect(tally).toEqual({ asked: 1, named: 0 });
            expect(searchMovie).not.toHaveBeenCalled();
            expect(getMovieSummary).not.toHaveBeenCalled();
            expect(cardTitleTranslation(ODYSSEY)).toBeNull();
        });

        it('a choice saved on a sheet renames its cards at once, every named copy too', async () => {
            const service = setUp();
            service.start();
            await jest.advanceTimersByTimeAsync(0);
            expect(cardTitleTranslation(MULTI)).toBe("L'Odyssée");

            await new TmdbMatchService().save(sheet, chosen);
            await jest.advanceTimersByTimeAsync(0);
            expect(bridge.dbSetTmdbCardTitles).toHaveBeenCalledWith('fr-FR', [
                expect.objectContaining({
                    title: ODYSSEY,
                    tmdbId: chosen.tmdbId,
                    name: "L'Odyssée (Nolan)",
                    poster: '/nolan.jpg',
                }),
                expect.objectContaining({
                    title: MULTI,
                    tmdbId: chosen.tmdbId,
                    name: "L'Odyssée (Nolan)",
                }),
            ]);
            expect(cardTitleTranslation(ODYSSEY)).toBe("L'Odyssée (Nolan)");
            expect(cardTitleTranslation(MULTI)).toBe("L'Odyssée (Nolan)");
            expect(cardTitleTranslation('FR - Up (2009)')).toBe('Là-haut');
            // No pass was asked for it.
            expect(bridge.dbGetTmdbCardTitleCandidates).not.toHaveBeenCalled();

            await new TmdbMatchService().save(sheet, { mode: 'provider' });
            await jest.advanceTimersByTimeAsync(0);
            expect(cardTitleTranslation(ODYSSEY)).toBeNull();
            expect(cardTitleTranslation(MULTI)).toBeNull();
        });

        it('follows nothing in English, with TMDB off, or once stopped', async () => {
            const service = setUp();
            service.start();
            await jest.advanceTimersByTimeAsync(0);
            language.set('en-US');
            await new TmdbMatchService().save(sheet, chosen);
            enabled.set(false);
            language.set('fr-FR');
            await new TmdbMatchService().save(sheet, chosen);
            enabled.set(true);
            service.stop();
            await new TmdbMatchService().save(sheet, chosen);
            await jest.advanceTimersByTimeAsync(0);
            expect(bridge.dbSetTmdbCardTitles).not.toHaveBeenCalled();
            expect(getMovieSummary).not.toHaveBeenCalled();
        });

        it('a TMDB error leaves the cards to the pass, which reads the choice', async () => {
            const warn = jest.spyOn(console, 'warn').mockImplementation();
            getMovieSummary.mockRejectedValueOnce(
                new TmdbApiError(429, 'busy')
            );
            const service = setUp();
            service.start();
            await jest.advanceTimersByTimeAsync(0);
            await new TmdbMatchService().save(sheet, chosen);
            await jest.advanceTimersByTimeAsync(0);
            expect(bridge.dbSetTmdbCardTitles).not.toHaveBeenCalled();
            expect(warn).toHaveBeenCalledWith(
                '[C204 d] card titles not followed:',
                expect.any(TmdbApiError)
            );
            expect(cardTitleTranslation(MULTI)).toBe("L'Odyssée");
            warn.mockRestore();
        });

        // 3B-C204D-COPIES-SANS-NOM-F1: the copies of the title and year that
        // TMDB left without a name (a miss, or the provider's own name) follow
        // the choice at once too, not at their next pass.
        describe('its copies without a name', () => {
            const NAMESAKE = 'The Odyssey (1997)';
            let unnamed: jest.Mock;

            /** The titles of every verdict written. */
            function writtenTitles(): string[] {
                const titles: string[] = [];
                for (const [, verdicts] of bridge.dbSetTmdbCardTitles.mock
                    .calls as [string, { title: string }[]][]) {
                    for (const verdict of verdicts) titles.push(verdict.title);
                }
                return titles;
            }

            /** Every request TMDB was sent. */
            function tmdbRequests(): unknown[] {
                return [
                    ...searchMovie.mock.calls,
                    ...searchTv.mock.calls,
                    ...getMovieSummary.mock.calls,
                    ...getTvAiring.mock.calls,
                ];
            }

            beforeEach(() => {
                unnamed = jest.fn(async () => [MULTI, NAMESAKE, 'Dune (2021)']);
                bridge.dbGetTmdbCardTitlesUnnamed = unnamed;
            });

            it('A. renames the film copies TMDB had named nothing, of that title and year only', async () => {
                bridge.dbGetTmdbCardTitles.mockResolvedValue([]);
                const service = setUp();
                service.start();
                await jest.advanceTimersByTimeAsync(0);

                await new TmdbMatchService().save(sheet, chosen);
                await jest.advanceTimersByTimeAsync(0);
                expect(unnamed).toHaveBeenCalledWith('fr-FR', 'movie');
                expect(writtenTitles().sort()).toEqual([
                    'FR - The Odyssey (2026)',
                    'The Odyssey [MULTI] (2026)',
                ]);
                expect(service.names().get('The Odyssey [MULTI] (2026)')).toBe(
                    "L'Odyssée (Nolan)"
                );
                expect(service.names().has('The Odyssey (1997)')).toBe(false);
                expect(cardTitleTranslation(MULTI)).toBe("L'Odyssée (Nolan)");
                // Read once, for this choice only: never at start.
                expect(unnamed).toHaveBeenCalledTimes(1);
            });

            it('B. reads the series copies for a series', async () => {
                const BEAR = 'FR - The Bear (2022)';
                const BEAR_MULTI = 'The Bear [MULTI] (2022)';
                unnamed.mockResolvedValue([BEAR_MULTI, 'The Bear (1990)']);
                getTvAiring.mockImplementation(async (id: number) => ({
                    id,
                    name: 'Le Grill',
                    poster_path: '/grill.jpg',
                }));
                const service = setUp();
                service.start();
                await jest.advanceTimersByTimeAsync(0);

                await new TmdbMatchService().save(
                    { ...sheet, mediaType: 'tv', itemId: '8', title: BEAR },
                    { mode: 'manual', tmdbId: 136315, title: 'Le Grill' }
                );
                await jest.advanceTimersByTimeAsync(0);
                expect(unnamed).toHaveBeenCalledWith('fr-FR', 'series');
                expect(writtenTitles().sort()).toEqual([BEAR, BEAR_MULTI]);
                expect(service.names().get(BEAR_MULTI)).toBe('Le Grill');
            });

            it('C. under a main without the call, follows as before: the sheet and the named copies', async () => {
                delete bridge.dbGetTmdbCardTitlesUnnamed;
                const service = setUp();
                service.start();
                await jest.advanceTimersByTimeAsync(0);

                await new TmdbMatchService().save(sheet, chosen);
                await jest.advanceTimersByTimeAsync(0);
                expect(writtenTitles().sort()).toEqual([
                    'FR - The Odyssey (2026)',
                    'The Odyssey [MULTI] (2026)',
                ]);
                expect(cardTitleTranslation(MULTI)).toBe("L'Odyssée (Nolan)");
                expect(unnamed).not.toHaveBeenCalled();
            });

            it('D. a failed read: the sheet and the named copies follow, said once', async () => {
                const warn = jest.spyOn(console, 'warn').mockImplementation();
                unnamed.mockRejectedValue(new Error('worker gone'));
                const service = setUp();
                service.start();
                await jest.advanceTimersByTimeAsync(0);

                await expect(
                    new TmdbMatchService().save(sheet, chosen)
                ).resolves.toBeUndefined();
                await jest.advanceTimersByTimeAsync(0);
                expect(writtenTitles()).toContain('FR - The Odyssey (2026)');
                expect(writtenTitles()).toContain(MULTI);
                expect(warn).toHaveBeenCalledWith(
                    expect.stringContaining('[C204 d]'),
                    expect.anything()
                );
                expect(warn).toHaveBeenCalledTimes(1);
                expect(cardTitleTranslation(ODYSSEY)).toBe("L'Odyssée (Nolan)");
                warn.mockRestore();
            });

            const leaving: [
                string,
                (service: TmdbCardTitlesService) => void,
            ][] = [
                ['stopped', (service) => service.stop()],
                ['TMDB switched off', () => enabled.set(false)],
                ['put in English', () => language.set('en-US')],
            ];
            it.each(leaving)(
                'E. asks TMDB nothing and writes nothing once %s during the read',
                async (_how, leave) => {
                    let give: (titles: string[]) => void = () => undefined;
                    unnamed.mockImplementation(
                        () =>
                            new Promise<string[]>((resolve) => {
                                give = resolve;
                            })
                    );
                    const setTitles = bridge.dbSetTmdbCardTitles;
                    const service = setUp();
                    service.start();
                    await jest.advanceTimersByTimeAsync(0);

                    await new TmdbMatchService().save(sheet, chosen);
                    await jest.advanceTimersByTimeAsync(0);
                    expect(unnamed).toHaveBeenCalledTimes(1);
                    leave(service);
                    give([MULTI]);
                    await jest.advanceTimersByTimeAsync(0);
                    expect(setTitles).not.toHaveBeenCalled();
                    expect(tmdbRequests()).toHaveLength(0);
                }
            );

            it('F. « Données du fournisseur » rewrites a copy without a name, asking TMDB nothing', async () => {
                bridge.dbGetTmdbCardTitles.mockResolvedValue([
                    ['FR - Up (2009)', 'Là-haut'],
                ]);
                unnamed.mockResolvedValue([MULTI]);
                const service = setUp();
                service.start();
                await jest.advanceTimersByTimeAsync(0);

                await new TmdbMatchService().save(sheet, { mode: 'provider' });
                await jest.advanceTimersByTimeAsync(0);
                expect(bridge.dbSetTmdbCardTitles).toHaveBeenCalledWith(
                    'fr-FR',
                    expect.arrayContaining([
                        expect.objectContaining({
                            title: 'The Odyssey [MULTI] (2026)',
                            tmdbId: null,
                            name: null,
                        }),
                    ])
                );
                expect(tmdbRequests()).toHaveLength(0);
                expect(cardTitleTranslation('FR - Up (2009)')).toBe('Là-haut');
            });

            it('« Automatique » asks every copy its automatic match again, named or not', async () => {
                const EN = 'EN - The Odyssey (2026)';
                unnamed.mockResolvedValue([EN, NAMESAKE]);
                const service = setUp();
                service.start();
                await jest.advanceTimersByTimeAsync(0);

                await new TmdbMatchService().save(sheet, null);
                await jest.advanceTimersByTimeAsync(0);
                expect(writtenTitles().sort()).toEqual([EN, ODYSSEY, MULTI]);
                expect(searchMovie).toHaveBeenCalled();
                expect(getMovieSummary).not.toHaveBeenCalled();
                expect(service.names().get(EN)).toBe("L'Odyssée");
                expect(service.names().get(MULTI)).toBe("L'Odyssée");
                expect(service.names().has(NAMESAKE)).toBe(false);
            });

            it('two choices in a row: each follows, and the last chosen is the one kept', async () => {
                // The first choice's TMDB answer comes late; the second asks nothing.
                getMovieSummary.mockImplementation(
                    (id: number) =>
                        new Promise((resolve) =>
                            setTimeout(
                                () =>
                                    resolve({
                                        id,
                                        title: "L'Odyssée (Nolan)",
                                        poster_path: '/nolan.jpg',
                                    }),
                                500
                            )
                        )
                );
                const service = setUp();
                service.start();
                await jest.advanceTimersByTimeAsync(0);

                await new TmdbMatchService().save(sheet, chosen);
                await new TmdbMatchService().save(sheet, { mode: 'provider' });
                await jest.advanceTimersByTimeAsync(5_000);
                expect(bridge.dbSetTmdbCardTitles).toHaveBeenCalledTimes(2);
                const last = bridge.dbSetTmdbCardTitles.mock.calls[1][1] as {
                    name: string | null;
                }[];
                expect(last.map((verdict) => verdict.name)).toEqual([
                    null,
                    null,
                ]);
                expect(cardTitleTranslation(ODYSSEY)).toBeNull();
                expect(cardTitleTranslation(MULTI)).toBeNull();
            });

            it('three choices in a row, the middle one failing: the last chosen is still the one kept', async () => {
                const warn = jest.spyOn(console, 'warn').mockImplementation();
                // The 1st choice's TMDB answer comes late; the 2nd fails at
                // once; the 3rd (« Données du fournisseur ») asks nothing.
                getMovieSummary.mockImplementation((id: number) =>
                    id === 999
                        ? Promise.reject(new TmdbApiError(429, 'busy'))
                        : new Promise((resolve) =>
                              setTimeout(
                                  () =>
                                      resolve({
                                          id,
                                          title: "L'Odyssée (Nolan)",
                                          poster_path: '/nolan.jpg',
                                      }),
                                  500
                              )
                          )
                );
                const service = setUp();
                service.start();
                await jest.advanceTimersByTimeAsync(0);

                await new TmdbMatchService().save(sheet, chosen);
                await new TmdbMatchService().save(sheet, {
                    mode: 'manual',
                    tmdbId: 999,
                    title: 'Une autre Odyssée',
                });
                await new TmdbMatchService().save(sheet, { mode: 'provider' });
                await jest.advanceTimersByTimeAsync(5_000);
                expect(warn).toHaveBeenCalledWith(
                    '[C204 d] card titles not followed:',
                    expect.any(TmdbApiError)
                );
                expect(bridge.dbSetTmdbCardTitles).toHaveBeenCalledTimes(2);
                const last = bridge.dbSetTmdbCardTitles.mock.calls[1][1] as {
                    name: string | null;
                }[];
                expect(last.map((verdict) => verdict.name)).toEqual([
                    null,
                    null,
                ]);
                expect(cardTitleTranslation(ODYSSEY)).toBeNull();
                expect(cardTitleTranslation(MULTI)).toBeNull();
                warn.mockRestore();
            });
        });
    });
});
