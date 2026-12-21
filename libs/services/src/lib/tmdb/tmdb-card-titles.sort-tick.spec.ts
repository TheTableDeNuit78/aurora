import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { type TmdbCardTitleCandidate } from '@iptvnator/shared/interfaces';
import { TmdbApiError } from '@iptvnator/shared/tmdb';
import { TmdbApiService } from './tmdb-api.service';
import { TmdbCacheService } from './tmdb-cache.service';
import { TmdbCardNamesTick } from './tmdb-card-names-tick';
import {
    TmdbCardPostersService,
    TmdbCardTitlesService,
} from './tmdb-card-titles.service';
import { TmdbRuntimeService } from './tmdb-runtime.service';
import { tellTmdbTitleChoice } from './tmdb-title-choice';

// C338 a (Hugo, 4 Dec 2026 at 00:47: « Fin de passe »): the Films and Séries
// grids sort again on the cards' names (C337 a) when `TmdbCardNamesTick`
// moves — the names read, the cache emptied, TMDB or the language switched, a
// sheet's choice followed, a pass or a poster look-up over having changed a
// name —, never at each packet of 25 names a pass writes.
describe('TmdbCardTitlesService — the grids’ sort tick (C338 a)', () => {
    const ODYSSEY = 'FR - The Odyssey (2026)';
    const enabled = signal(true);
    const language = signal('fr-FR');
    const clears = signal(0);
    let batches: (TmdbCardTitleCandidate[] | Error)[];
    let bridge: {
        dbGetTmdbCardTitles: jest.Mock;
        dbGetTmdbCardTitleCandidates: jest.Mock;
        dbSetTmdbCardTitles: jest.Mock;
        tmdbCardTitlesStartMs?: unknown;
        dbGetTmdbCardPosters?: jest.Mock;
    };
    let searchMovie: jest.Mock;
    let searchTv: jest.Mock;
    let getTvAiring: jest.Mock;

    const odysseyFound = [
        {
            id: 11,
            title: "L'Odyssée",
            original_title: 'The Odyssey',
            release_date: '2026-07-17',
        },
    ];
    /** « Motaa », « Motab »…: distinct names, each found by TMDB. */
    const word = (index: number) =>
        `Mot${String.fromCharCode(97 + Math.floor(index / 26))}${String.fromCharCode(97 + (index % 26))}`;
    const candidates = (count: number, from = 0): TmdbCardTitleCandidate[] =>
        Array.from({ length: count }, (_, index) => ({
            title: `FR - ${word(from + index)} (2020)`,
            type: 'movie' as const,
        }));

    function setUp(): {
        service: TmdbCardTitlesService;
        tick: TmdbCardNamesTick;
    } {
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
                        getMovieSummary: jest.fn(),
                        getTvAiring,
                    },
                },
                { provide: TmdbCacheService, useValue: { clears } },
            ],
        });
        return {
            service: TestBed.inject(TmdbCardTitlesService),
            tick: TestBed.inject(TmdbCardNamesTick),
        };
    }

    /** `start()`, its names read, its first effects run: the tick at 1. */
    async function started(): Promise<{
        service: TmdbCardTitlesService;
        tick: TmdbCardNamesTick;
    }> {
        const made = setUp();
        TestBed.tick();
        expect(made.tick.version()).toBe(0);
        made.service.start();
        await jest.advanceTimersByTimeAsync(0);
        TestBed.tick();
        return made;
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
        searchMovie = jest.fn(async (query: string) => {
            if (query === 'The Odyssey') return odysseyFound;
            if (!query.startsWith('Mot')) return [];
            return [
                {
                    id: 1000 + query.charCodeAt(4) * 26 + query.charCodeAt(5),
                    title: `Le ${query}`,
                    original_title: query,
                    release_date: '2020-03-01',
                },
            ];
        });
        searchTv = jest.fn(async () => []);
        getTvAiring = jest.fn();
        bridge = {
            dbGetTmdbCardTitles: jest
                .fn()
                .mockResolvedValue([['FR - Up (2009)', 'Là-haut']]),
            dbGetTmdbCardTitleCandidates: jest.fn(async () => {
                const next = batches.shift() ?? [];
                if (next instanceof Error) throw next;
                return next;
            }),
            dbSetTmdbCardTitles: jest.fn(
                async (_language: string, verdicts: unknown[]) => ({
                    success: true,
                    saved: verdicts.length,
                })
            ),
            // No pass of its own: each test asks for it.
            tmdbCardTitlesStartMs: -1,
        };
        (window as unknown as { electron: unknown }).electron = bridge;
    });

    afterEach(() => {
        TestBed.resetTestingModule();
        delete (window as unknown as { electron?: unknown }).electron;
        jest.useRealTimers();
    });

    it('moves once the names are read at the start', async () => {
        const { service, tick } = await started();
        expect(service.names().get('FR - Up (2009)')).toBe('Là-haut');
        expect(tick.version()).toBe(1);
    });

    it('moves once at the end of a pass, never at its packets of 25', async () => {
        const { service, tick } = await started();
        const seen: { version: number; named: number }[] = [];
        bridge.dbSetTmdbCardTitles.mockImplementation(
            async (_language: string, verdicts: unknown[]) => {
                seen.push({
                    version: tick.version(),
                    named: service.names().size,
                });
                return { success: true, saved: verdicts.length };
            }
        );
        batches = [candidates(60)];
        const tally = await settle(service.pass());
        TestBed.tick();

        expect(tally).toEqual({ asked: 60, named: 60 });
        // Three writes (25, 25, 10): the names grew between them, the tick
        // did not move.
        expect(seen).toEqual([
            { version: 1, named: 1 },
            { version: 1, named: 26 },
            { version: 1, named: 51 },
        ]);
        expect(service.names().size).toBe(61);
        expect(tick.version()).toBe(2);
    });

    it('does not move for a pass that changes no name', async () => {
        bridge.dbGetTmdbCardTitles.mockResolvedValue([[ODYSSEY, "L'Odyssée"]]);
        const { service, tick } = await started();
        batches = [
            [
                { title: ODYSSEY, type: 'movie' },
                { title: 'FR - Inconnu (2020)', type: 'movie' },
            ],
        ];
        const tally = await settle(service.pass());
        TestBed.tick();

        expect(tally).toEqual({ asked: 2, named: 1 });
        expect(bridge.dbSetTmdbCardTitles).toHaveBeenCalledTimes(1);
        expect(service.names().get(ODYSSEY)).toBe("L'Odyssée");
        expect(tick.version()).toBe(1);
    });

    it('moves once when a pass that changed names breaks off', async () => {
        const { service, tick } = await started();
        batches = [candidates(30), new Error('base closed')];
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => {
            /* the pass says it stopped */
        });
        await settle(service.pass());
        TestBed.tick();
        warn.mockRestore();

        expect(bridge.dbSetTmdbCardTitles).toHaveBeenCalledTimes(2);
        expect(service.names().size).toBe(31);
        expect(tick.version()).toBe(2);
    });

    it('moves once when a refused key (401) stops a pass that named a card', async () => {
        const { service, tick } = await started();
        searchMovie.mockImplementation(async (query: string) => {
            if (query === 'Second') throw new TmdbApiError(401, 'Unauthorized');
            return query === 'The Odyssey' ? odysseyFound : [];
        });
        batches = [
            [
                { title: ODYSSEY, type: 'movie' },
                { title: 'FR - Second (2020)', type: 'movie' },
            ],
        ];
        await settle(service.pass());
        TestBed.tick();

        expect(service.names().get(ODYSSEY)).toBe("L'Odyssée");
        expect(tick.version()).toBe(2);
    });

    it('moves when the TMDB cache is emptied', async () => {
        const { service, tick } = await started();
        clears.set(1);
        TestBed.tick();
        expect(service.names().size).toBe(0);
        expect(tick.version()).toBe(2);
    });

    it('moves at each switch of TMDB or of the language, not at the first look', async () => {
        const { tick } = await started();
        enabled.set(false);
        TestBed.tick();
        expect(tick.version()).toBe(2);
        enabled.set(true);
        TestBed.tick();
        expect(tick.version()).toBe(3);

        language.set('en-US');
        TestBed.tick();
        expect(tick.version()).toBe(4);
        // TMDB off while the app is in English: the cards keep their names.
        enabled.set(false);
        TestBed.tick();
        expect(tick.version()).toBe(4);
    });

    it('moves once a sheet’s choice is followed and written', async () => {
        const { service, tick } = await started();
        tellTmdbTitleChoice({
            mediaType: 'movie',
            title: ODYSSEY,
            choice: null,
        });
        await jest.advanceTimersByTimeAsync(1_000);
        TestBed.tick();

        expect(bridge.dbSetTmdbCardTitles).toHaveBeenCalledTimes(1);
        expect(service.names().get(ODYSSEY)).toBe("L'Odyssée");
        expect(tick.version()).toBe(2);
    });

    it('never moves on the web, without the bridge: the provider’s titles', async () => {
        delete (window as unknown as { electron?: unknown }).electron;
        const { service, tick } = setUp();
        TestBed.tick();
        service.start();
        await jest.advanceTimersByTimeAsync(0);
        clears.set(1);
        TestBed.tick();
        enabled.set(false);
        TestBed.tick();
        language.set('en-US');
        TestBed.tick();
        expect(tick.version()).toBe(0);
    });

    describe('the posters asked by number (C161 c)', () => {
        const BEAR = { title: 'The Bear', type: 'series' as const };

        beforeEach(() => {
            Object.assign(bridge, {
                dbGetTmdbCardPosters: jest.fn(
                    async (
                        _language: string,
                        titles: TmdbCardTitleCandidate[]
                    ) =>
                        titles.map(() => ({
                            path: null,
                            askId: 136315,
                            judged: true,
                        }))
                ),
            });
            getTvAiring.mockResolvedValue({
                id: 136315,
                name: 'The Bear : Sur le grill',
                poster_path: '/bear.jpg',
            });
        });

        const askPoster = async () => {
            TestBed.inject(TmdbCardPostersService).posterOf(
                BEAR.title,
                BEAR.type
            );
            await settle(Promise.resolve());
            await jest.advanceTimersByTimeAsync(1_000);
            TestBed.tick();
        };

        it('moves once when a look-up by number names a card', async () => {
            const { service, tick } = await started();
            await askPoster();
            expect(getTvAiring).toHaveBeenCalledTimes(1);
            expect(service.names().get(BEAR.title)).toBe(
                'The Bear : Sur le grill'
            );
            expect(tick.version()).toBe(2);
        });

        it('does not move when the look-up gives back the name worn', async () => {
            bridge.dbGetTmdbCardTitles.mockResolvedValue([
                [BEAR.title, 'The Bear : Sur le grill'],
            ]);
            const { tick } = await started();
            await askPoster();
            expect(getTvAiring).toHaveBeenCalledTimes(1);
            expect(bridge.dbSetTmdbCardTitles).toHaveBeenCalledTimes(1);
            expect(tick.version()).toBe(1);
        });
    });
});
