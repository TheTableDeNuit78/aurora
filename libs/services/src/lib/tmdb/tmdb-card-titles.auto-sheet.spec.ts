import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TmdbApiService } from './tmdb-api.service';
import { TmdbCacheService } from './tmdb-cache.service';
import { TmdbCardTitlesService } from './tmdb-card-titles.service';
import { TmdbRuntimeService } from './tmdb-runtime.service';
import { TmdbMatchService, type TmdbMatchIdentity } from './tmdb-match.service';

// C204 c with C204 d: « Automatique » chosen on a sheet renames its cards at
// once with the name the pass gives them — and the pass now parts a film's
// tied namesakes by its provider's sheet first (Hugo, 29 Nov 2026 at 18:36:
// « la fiche du fournisseur d'abord, puis son affiche, sinon rien »). Without
// it, « FR - The Odyssey (2026) » set back to « Automatique » would keep, 30
// days, a name the pass never gives.
describe('TmdbCardTitlesService, « Automatique » and the provider sheet (C204 c)', () => {
    const ODYSSEY = 'FR - The Odyssey (2026)';
    const MULTI = 'The Odyssey [MULTI] (2026)';
    const NOLAN = 1368337;
    const ASYLUM = 1698863;
    const identity: TmdbMatchIdentity = {
        provider: 'xtream',
        playlistId: 'source-a',
        mediaType: 'movie',
        itemId: '7',
        title: ODYSSEY,
    };
    const enabled = signal(true);
    const language = signal('fr-FR');
    const clears = signal(0);
    let bridge: Record<string, unknown>;
    let setTitles: jest.Mock;
    let providerSheet: jest.Mock;
    let searchMovie: jest.Mock;
    let getMovieSummary: jest.Mock;

    async function started(): Promise<TmdbCardTitlesService> {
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
                        searchTv: jest.fn(async () => []),
                        getPosterFiles: jest.fn(async () => []),
                        getMovieSummary,
                        getTvAiring: jest.fn(),
                        getMovieWithCredits: jest.fn(),
                    },
                },
                { provide: TmdbCacheService, useValue: { clears } },
            ],
        });
        const service = TestBed.inject(TmdbCardTitlesService);
        service.start();
        await jest.advanceTimersByTimeAsync(0);
        return service;
    }

    /** The last verdict written for each title: its TMDB number. */
    function written(): Map<string, number | null> {
        const numbers = new Map<string, number | null>();
        for (const [, verdicts] of setTitles.mock.calls as [
            string,
            { title: string; tmdbId: number | null }[],
        ][]) {
            for (const verdict of verdicts) {
                numbers.set(verdict.title, verdict.tmdbId);
            }
        }
        return numbers;
    }

    beforeEach(() => {
        jest.useFakeTimers();
        localStorage.clear();
        enabled.set(true);
        language.set('fr-FR');
        clears.set(0);
        // TMDB's French answer of 29 Nov 2026: two 2026 « The Odyssey », no
        // poster of the provider to part them.
        searchMovie = jest.fn(async () => [
            {
                id: NOLAN,
                title: "L'Odyssée",
                original_title: 'The Odyssey',
                release_date: '2026-07-15',
                poster_path: '/jKf0p3fhO893ROvRuvuSDsZSvK6.jpg',
            },
            {
                id: ASYLUM,
                title: 'The Odyssey',
                original_title: 'The Odyssey',
                release_date: '2026-07-03',
                poster_path: '/b0z3ViIC5AkbJoqxmTpqyjgmoJs.jpg',
            },
        ]);
        getMovieSummary = jest.fn(async (id: number) => ({
            id,
            title: "L'Odyssée",
            poster_path: '/jKf0p3fhO893ROvRuvuSDsZSvK6.jpg',
        }));
        setTitles = jest.fn(async (_language: string, verdicts: unknown[]) => ({
            success: true,
            saved: verdicts.length,
        }));
        providerSheet = jest.fn(async () => ({
            info: { tmdb_id: String(ASYLUM) },
        }));
        bridge = {
            dbGetTmdbCardTitles: jest
                .fn()
                .mockResolvedValue([[MULTI, "L'Odyssée"]]),
            dbGetTmdbCardTitleCandidates: jest.fn(async () => []),
            dbSetTmdbCardTitles: setTitles,
            tmdbCardTitlesStartMs: 60_000,
            onTmdbCardTitlesKick: jest.fn(() => jest.fn()),
            dbGetTmdbCardProviderPosters: jest.fn(async () => []),
            dbGetTmdbCardProviderSheet: providerSheet,
        };
        (window as unknown as { electron: unknown }).electron = bridge;
    });

    afterEach(() => {
        TestBed.resetTestingModule();
        delete (window as unknown as { electron?: unknown }).electron;
        localStorage.clear();
        jest.restoreAllMocks();
        jest.useRealTimers();
    });

    it('names every copy at once by the provider’s sheet, as the pass would', async () => {
        await started();

        await new TmdbMatchService().save(identity, null);
        await jest.advanceTimersByTimeAsync(0);
        expect(written()).toEqual(
            new Map([
                [ODYSSEY, ASYLUM],
                [MULTI, ASYLUM],
            ])
        );
        expect(providerSheet).toHaveBeenCalledTimes(2);
        expect(providerSheet).toHaveBeenCalledWith(ODYSSEY);
        expect(providerSheet).toHaveBeenCalledWith(MULTI);
    });

    it('reads no sheet for a choice by hand, nor for « Données du fournisseur »', async () => {
        await started();

        await new TmdbMatchService().save(identity, {
            mode: 'manual',
            tmdbId: NOLAN,
            title: "L'Odyssée",
        });
        await new TmdbMatchService().save(identity, { mode: 'provider' });
        await jest.advanceTimersByTimeAsync(0);
        expect(setTitles).toHaveBeenCalledTimes(2);
        expect(providerSheet).not.toHaveBeenCalled();
    });

    it('leaves the namesakes tied, as before, under a main without the call', async () => {
        delete bridge['dbGetTmdbCardProviderSheet'];
        await started();

        await new TmdbMatchService().save(identity, null);
        await jest.advanceTimersByTimeAsync(0);
        expect(written()).toEqual(
            new Map([
                [ODYSSEY, null],
                [MULTI, null],
            ])
        );
    });
});
