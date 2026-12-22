import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type {
    TmdbCardTitleCandidate,
    TmdbCardTitleVerdict,
} from '@iptvnator/shared/interfaces';
import type {
    TmdbMovieDetails,
    TmdbSearchResult,
} from '@iptvnator/shared/tmdb';
import { TmdbApiService } from './tmdb-api.service';
import { TmdbCacheService } from './tmdb-cache.service';
import { TmdbCardTitlesService } from './tmdb-card-titles.service';
import { TmdbRuntimeService } from './tmdb-runtime.service';

/**
 * C204 c (Hugo, 29 Nov 2026 at 18:36): in the French-names pass, a film the
 * search leaves tied with its namesakes asks its provider's sheet — once,
 * through the main process —, and only such a film. A sheet not read is said
 * once in the pass; a pass stopped while a sheet is asked writes nothing.
 */
const ODYSSEY = 'FR - The Odyssey (2026)';
const TWIN = 'FR - Synthetic Twin (2020)';
const DUNE = 'FR - Dune (2021)';
const CANDIDATES: TmdbCardTitleCandidate[] = [
    { title: ODYSSEY, type: 'movie' },
    { title: TWIN, type: 'movie' },
    { title: DUNE, type: 'movie' },
];

const RESULTS: Record<string, TmdbSearchResult[]> = {
    'The Odyssey': [
        {
            id: 1368337,
            title: "L'Odyssée",
            original_title: 'The Odyssey',
            release_date: '2026-07-15',
            poster_path: '/jKf0p3fhO893ROvRuvuSDsZSvK6.jpg',
        },
        {
            id: 1698863,
            title: 'The Odyssey',
            original_title: 'The Odyssey',
            release_date: '2026-07-03',
            poster_path: '/b0z3ViIC5AkbJoqxmTpqyjgmoJs.jpg',
        },
    ],
    'Synthetic Twin': [
        { id: 501, title: 'Synthetic Twin', release_date: '2020-01-10' },
        { id: 502, title: 'Synthetic Twin', release_date: '2020-06-10' },
    ],
    Dune: [{ id: 438631, title: 'Dune', release_date: '2021-09-15' }],
};

const SHEETS: Record<string, Record<string, unknown>> = {
    [ODYSSEY]: { tmdb_id: '1698863' },
    [TWIN]: { tmdb_id: '502' },
    [DUNE]: { tmdb_id: '438631' },
};

type Sheet = { info: Record<string, unknown> } | { failed: string } | null;

describe('TmdbCardTitlesService — C204 c, a tied film’s provider sheet', () => {
    const enabled = signal(true);
    const language = signal('fr-FR');
    const clears = signal(0);
    let api: {
        searchMovie: jest.Mock;
        searchTv: jest.Mock;
        getPosterFiles: jest.Mock;
        getMovieSummary: jest.Mock;
        getTvAiring: jest.Mock;
        getMovieWithCredits: jest.Mock;
    };
    let sheet: jest.Mock<Promise<Sheet>, [string]>;
    let written: TmdbCardTitleVerdict[];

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
                { provide: TmdbApiService, useValue: api },
                { provide: TmdbCacheService, useValue: { clears } },
            ],
        });
        return TestBed.inject(TmdbCardTitlesService);
    }

    async function settle<T>(promise: Promise<T>): Promise<T> {
        let done = false;
        let value: T | undefined;
        void promise.then((result) => {
            done = true;
            value = result;
        });
        for (let step = 0; step < 500 && !done; step += 1) {
            await jest.advanceTimersByTimeAsync(200);
        }
        if (!done) throw new Error('the pass never ended');
        return value as T;
    }

    beforeEach(() => {
        jest.useFakeTimers();
        enabled.set(true);
        language.set('fr-FR');
        written = [];
        api = {
            searchMovie: jest.fn(
                async (query: string): Promise<TmdbSearchResult[]> =>
                    RESULTS[query] ?? []
            ),
            searchTv: jest.fn(async (): Promise<TmdbSearchResult[]> => []),
            getPosterFiles: jest.fn(async (): Promise<string[]> => []),
            getMovieSummary: jest.fn(),
            getTvAiring: jest.fn(),
            getMovieWithCredits: jest.fn(
                async (id: number): Promise<TmdbMovieDetails> => ({
                    id,
                    runtime: id === 1698863 ? 88 : 173,
                    credits: {
                        crew: [
                            {
                                name:
                                    id === 1698863
                                        ? 'Synthetic Asylum'
                                        : 'Christopher Nolan',
                                job: 'Director',
                            },
                        ],
                    },
                })
            ),
        };
        sheet = jest.fn(async (title: string): Promise<Sheet> => ({
            info: SHEETS[title],
        }));
        let served = 0;
        (window as unknown as { electron: unknown }).electron = {
            dbGetTmdbCardTitles: jest.fn().mockResolvedValue([]),
            dbGetTmdbCardTitleCandidates: jest.fn(async () =>
                served++ === 0 ? CANDIDATES : []
            ),
            dbSetTmdbCardTitles: jest.fn(
                async (_language: string, verdicts: TmdbCardTitleVerdict[]) => {
                    written.push(...verdicts);
                    return { success: true, saved: verdicts.length };
                }
            ),
            dbGetTmdbCardProviderSheet: sheet,
            // No pass of its own: each test asks for it.
            tmdbCardTitlesStartMs: -1,
        };
    });

    afterEach(() => {
        TestBed.resetTestingModule();
        delete (window as unknown as { electron?: unknown }).electron;
        jest.useRealTimers();
        jest.restoreAllMocks();
    });

    it('asks the sheet of each tied film once, never of a film the search names alone', async () => {
        const service = setUp();
        const tally = await settle(service.pass());
        expect(tally.asked).toBe(3);
        expect(sheet).toHaveBeenCalledTimes(2);
        expect(sheet).toHaveBeenCalledWith(ODYSSEY);
        expect(sheet).toHaveBeenCalledWith(TWIN);
        expect(sheet).not.toHaveBeenCalledWith(DUNE);
        const byTitle = new Map(written.map((v) => [v.title, v.tmdbId]));
        expect(byTitle.get(ODYSSEY)).toBe(1698863);
        expect(byTitle.get(TWIN)).toBe(502);
        expect(byTitle.get(DUNE)).toBe(438631);
    });

    it('says once in the pass that sheets were not read, and keeps the tied films without a name', async () => {
        const warn = jest
            .spyOn(console, 'warn')
            .mockImplementation(() => undefined);
        sheet.mockImplementation(async (title: string) => {
            if (title === ODYSSEY) throw new Error('unreachable');
            return { failed: 'HTTP 503' };
        });
        const service = setUp();
        await settle(service.pass());
        expect(sheet).toHaveBeenCalledTimes(2);
        expect(warn).toHaveBeenCalledTimes(1);
        expect(String(warn.mock.calls[0][0])).toContain('[C204 c]');
        const byTitle = new Map(written.map((v) => [v.title, v.tmdbId]));
        expect(byTitle.get(ODYSSEY)).toBeNull();
        expect(byTitle.get(TWIN)).toBeNull();
        expect(byTitle.get(DUNE)).toBe(438631);
    });

    it('takes no sheet for a film whose sheet the main no longer finds (null)', async () => {
        const warn = jest
            .spyOn(console, 'warn')
            .mockImplementation(() => undefined);
        sheet.mockResolvedValue(null);
        const service = setUp();
        await settle(service.pass());
        expect(warn).not.toHaveBeenCalled();
        expect(written.find((v) => v.title === ODYSSEY)?.tmdbId).toBeNull();
    });

    it('asks no sheet of an older main without one', async () => {
        delete (window as unknown as { electron: Record<string, unknown> })
            .electron['dbGetTmdbCardProviderSheet'];
        const service = setUp();
        const tally = await settle(service.pass());
        expect(tally.asked).toBe(3);
        expect(written.find((v) => v.title === ODYSSEY)?.tmdbId).toBeNull();
    });

    it.each<[string, Record<string, unknown>]>([
        ['its TMDB number', { tmdb_id: '1698863' }],
        ['its director, TMDB still to ask', { director: 'Synthetic Asylum' }],
    ])(
        'writes nothing, nor asks TMDB, once stopped while a sheet is asked (%s)',
        async (_, info) => {
            let answer: (sheet: Sheet) => void = () => undefined;
            sheet.mockImplementation(
                () =>
                    new Promise<Sheet>((resolve) => {
                        answer = resolve;
                    })
            );
            const service = setUp();
            const pass = service.pass();
            await jest.advanceTimersByTimeAsync(0);
            expect(sheet).toHaveBeenCalledTimes(1);
            const searches = api.searchMovie.mock.calls.length;
            service.stop();
            answer({ info });
            await settle(pass);
            expect(written).toEqual([]);
            expect(api.searchMovie).toHaveBeenCalledTimes(searches);
            expect(api.getMovieWithCredits).not.toHaveBeenCalled();
            expect(sheet).toHaveBeenCalledTimes(1);
        }
    );

    it.each<[string, () => void]>([
        ['TMDB switched off', () => enabled.set(false)],
        ['the app put in English', () => language.set('en-US')],
    ])('writes nothing once %s while a sheet is asked', async (_, leave) => {
        let answer: (sheet: Sheet) => void = () => undefined;
        sheet.mockImplementation(
            () =>
                new Promise<Sheet>((resolve) => {
                    answer = resolve;
                })
        );
        const service = setUp();
        const pass = service.pass();
        await jest.advanceTimersByTimeAsync(0);
        leave();
        answer({ info: { director: 'Synthetic Asylum' } });
        await settle(pass);
        expect(written).toEqual([]);
        expect(api.getMovieWithCredits).not.toHaveBeenCalled();
    });
});
