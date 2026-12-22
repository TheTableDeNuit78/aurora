import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
    type TmdbCardTitleCandidate,
    type TmdbCardTitleVerdict,
} from '@iptvnator/shared/interfaces';
import { TmdbApiService } from './tmdb-api.service';
import { TmdbCacheService } from './tmdb-cache.service';
import { TmdbCardTitlesService } from './tmdb-card-titles.service';
import { TmdbRuntimeService } from './tmdb-runtime.service';
import { tmdbMatchTitleKey } from './tmdb-title-choice';

// 3B-RECHERCHE-TITRE-ORIGINE (C320 b; Hugo, 3 Dec 2026 at 14:18: « 320B »):
// a match written before the original titles were kept comes back to the pass
// with its TMDB number — asked once by it, never searched again; the title's
// choice made by hand on a sheet (C204 d) still comes first.
describe('TmdbCardTitlesService and the original titles', () => {
    const FIGURES = "FR - Les Figures de l'ombre (2016)";
    let batches: TmdbCardTitleCandidate[][];
    let bridge: {
        dbGetTmdbCardTitles: jest.Mock;
        dbGetTmdbCardTitleCandidates: jest.Mock;
        dbSetTmdbCardTitles: jest.Mock;
        tmdbCardTitlesStartMs?: unknown;
        onTmdbCardTitlesKick: jest.Mock;
    };
    let api: {
        searchMovie: jest.Mock;
        searchTv: jest.Mock;
        getMovieSummary: jest.Mock;
        getTvAiring: jest.Mock;
    };

    function setUp(): TmdbCardTitlesService {
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: TmdbRuntimeService,
                    useValue: {
                        isEnabled: () => true,
                        language: () => 'fr-FR',
                        apiKey: () => 'key',
                    },
                },
                { provide: TmdbApiService, useValue: api },
                { provide: TmdbCacheService, useValue: { clears: signal(0) } },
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

    /** Every verdict the pass wrote, in order. */
    const written = (): TmdbCardTitleVerdict[] =>
        bridge.dbSetTmdbCardTitles.mock.calls.reduce(
            (all: TmdbCardTitleVerdict[], call: unknown[]) =>
                all.concat(call[1] as TmdbCardTitleVerdict[]),
            []
        );

    async function passOver(candidates: TmdbCardTitleCandidate[]) {
        const service = setUp();
        service.start();
        await jest.advanceTimersByTimeAsync(0);
        batches = [candidates];
        return settle(service.pass());
    }

    beforeEach(() => {
        jest.useFakeTimers();
        localStorage.clear();
        batches = [];
        api = {
            searchMovie: jest.fn(async () => []),
            searchTv: jest.fn(async () => []),
            getMovieSummary: jest.fn(async (id: number) => ({
                id,
                title:
                    id === 381284 ? "Les Figures de l'ombre" : 'Un autre film',
                original_title:
                    id === 381284 ? 'Hidden Figures' : 'Another Film',
                poster_path: '/figures.jpg',
            })),
            getTvAiring: jest.fn(async (id: number) => ({
                id,
                name: 'FBI : Duo très spécial',
                original_name: 'White Collar',
                poster_path: null,
            })),
        };
        bridge = {
            dbGetTmdbCardTitles: jest.fn().mockResolvedValue([]),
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
            onTmdbCardTitlesKick: jest.fn(() => jest.fn()),
        };
        (window as unknown as { electron: unknown }).electron = bridge;
    });

    afterEach(() => {
        TestBed.resetTestingModule();
        localStorage.clear();
        delete (window as unknown as { electron?: unknown }).electron;
        jest.useRealTimers();
    });

    it('asks a match without its original once, by its number, never by a search', async () => {
        await passOver([{ title: FIGURES, type: 'movie', tmdbId: 381284 }]);
        expect(api.getMovieSummary).toHaveBeenCalledWith(
            381284,
            'fr-FR',
            expect.anything()
        );
        expect(api.getMovieSummary).toHaveBeenCalledTimes(1);
        expect(api.searchMovie).not.toHaveBeenCalled();
        const [verdict] = written();
        expect(verdict.original).toBe('Hidden Figures');
        expect(verdict).toMatchObject({
            title: FIGURES,
            type: 'movie',
            tmdbId: 381284,
            name: null,
            poster: '/figures.jpg',
        });
        expect(written()).toHaveLength(1);
    });

    it('a series by its number too', async () => {
        await passOver([
            { title: 'FR - FBI : Duo très spécial', type: 'series', tmdbId: 1 },
        ]);
        expect(api.getTvAiring).toHaveBeenCalledWith(
            1,
            'fr-FR',
            expect.anything()
        );
        expect(api.searchTv).not.toHaveBeenCalled();
        expect(written()[0].original).toBe('White Collar');
    });

    it('« Données du fournisseur » comes first: nothing asked, no original', async () => {
        localStorage.setItem(
            tmdbMatchTitleKey('movie', FIGURES) as string,
            JSON.stringify({ mode: 'provider' })
        );
        await passOver([{ title: FIGURES, type: 'movie', tmdbId: 381284 }]);
        expect(api.getMovieSummary).not.toHaveBeenCalled();
        expect(api.searchMovie).not.toHaveBeenCalled();
        const [verdict] = written();
        expect(verdict.tmdbId).toBeNull();
        expect(verdict.original ?? null).toBeNull();
    });

    it('« Choisir dans TMDB » comes first: the chosen film’s original', async () => {
        localStorage.setItem(
            tmdbMatchTitleKey('movie', FIGURES) as string,
            JSON.stringify({
                mode: 'manual',
                tmdbId: 777,
                title: 'Un autre film',
            })
        );
        await passOver([{ title: FIGURES, type: 'movie', tmdbId: 381284 }]);
        expect(api.getMovieSummary).toHaveBeenCalledTimes(1);
        expect(api.getMovieSummary).toHaveBeenCalledWith(
            777,
            'fr-FR',
            expect.anything()
        );
        expect(written()[0]).toMatchObject({
            tmdbId: 777,
            original: 'Another Film',
        });
    });

    it('a candidate without a number is searched, its original kept', async () => {
        api.searchMovie.mockImplementation(async () => [
            {
                id: 381284,
                title: "Les Figures de l'ombre",
                original_title: 'Hidden Figures',
                release_date: '2016-12-10',
            },
        ]);
        await passOver([{ title: FIGURES, type: 'movie' }]);
        expect(api.searchMovie).toHaveBeenCalled();
        expect(api.getMovieSummary).not.toHaveBeenCalled();
        expect(written()[0]).toMatchObject({
            tmdbId: 381284,
            original: 'Hidden Figures',
        });
    });
});
