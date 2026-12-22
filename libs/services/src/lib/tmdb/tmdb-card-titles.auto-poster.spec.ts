import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TmdbApiService } from './tmdb-api.service';
import { TmdbCacheService } from './tmdb-cache.service';
import { TmdbCardTitlesService } from './tmdb-card-titles.service';
import { TmdbRuntimeService } from './tmdb-runtime.service';
import { TmdbMatchService, type TmdbMatchIdentity } from './tmdb-match.service';

// 3B-C204D-AUTO-AFFICHE-F1 (C204 d; Hugo, C260 1: « les homonymes avec leur
// affiche, leur année ET leur réalisateur ; son choix gardé, la carte et la
// fiche suivent »): « Automatique » chosen on a sheet renames its cards at
// once by the provider's poster, as the pass does — never the provider's name
// while same-titled, same-year namesakes wait for the next pass.
describe('TmdbCardTitlesService, « Automatique » and the provider posters (C204 d)', () => {
    const ODYSSEY = 'FR - The Odyssey (2026)';
    const MULTI = 'The Odyssey [MULTI] (2026)';
    /** The provider's poster: TMDB's own file of the namesake 22. */
    const POSTER =
        'https://image.tmdb.org/t/p/w600_and_h900_bestv2/odyssey-b.jpg';
    const sheet: TmdbMatchIdentity = {
        provider: 'xtream',
        playlistId: 'source-a',
        mediaType: 'movie',
        itemId: '7',
        title: ODYSSEY,
    };
    const enabled = signal(true);
    const language = signal('fr-FR');
    const clears = signal(0);
    let bridge: {
        dbGetTmdbCardTitles: jest.Mock;
        dbGetTmdbCardTitleCandidates: jest.Mock;
        dbSetTmdbCardTitles: jest.Mock;
        tmdbCardTitlesStartMs: number;
        onTmdbCardTitlesKick: jest.Mock;
        dbGetTmdbCardProviderPosters?: jest.Mock;
    };
    let setTitles: jest.Mock;
    let providerPosters: jest.Mock;
    let searchMovie: jest.Mock;
    let getMovieSummary: jest.Mock;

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
                        searchTv: jest.fn(async () => []),
                        getPosterFiles: jest.fn(async () => []),
                        getMovieSummary,
                        getTvAiring: jest.fn(),
                    },
                },
                { provide: TmdbCacheService, useValue: { clears } },
            ],
        });
        return TestBed.inject(TmdbCardTitlesService);
    }

    /** The service started, the names it wears read; its pass a minute away. */
    async function started(): Promise<TmdbCardTitlesService> {
        const service = setUp();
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
        // Two 2026 films called « The Odyssey », whatever is searched: the
        // title and the year cannot part them, only their posters.
        searchMovie = jest.fn(async () => [
            {
                id: 11,
                title: "L'Odyssée (A)",
                original_title: 'The Odyssey',
                release_date: '2026-07-17',
                poster_path: '/odyssey-a.jpg',
            },
            {
                id: 22,
                title: "L'Odyssée (B)",
                original_title: 'The Odyssey',
                release_date: '2026-07-17',
                poster_path: '/odyssey-b.jpg',
            },
        ]);
        getMovieSummary = jest.fn(async (id: number) => ({
            id,
            title: "L'Odyssée (Nolan)",
            poster_path: '/nolan.jpg',
        }));
        setTitles = jest.fn(async (_language: string, verdicts: unknown[]) => ({
            success: true,
            saved: verdicts.length,
        }));
        providerPosters = jest.fn(async (_type: string, titles: string[]) =>
            titles.map((title) => ({ title, providerPoster: POSTER }))
        );
        bridge = {
            dbGetTmdbCardTitles: jest.fn().mockResolvedValue([
                ['FR - Up (2009)', 'Là-haut'],
                [MULTI, "L'Odyssée"],
            ]),
            dbGetTmdbCardTitleCandidates: jest.fn(async () => []),
            dbSetTmdbCardTitles: setTitles,
            tmdbCardTitlesStartMs: 60_000,
            onTmdbCardTitlesKick: jest.fn(() => jest.fn()),
            dbGetTmdbCardProviderPosters: providerPosters,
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

    it('B. names every copy at once by the provider’s poster, as the pass would', async () => {
        const service = await started();
        expect(service.names().get(MULTI)).toBe("L'Odyssée");

        await new TmdbMatchService().save(sheet, null);
        await jest.advanceTimersByTimeAsync(0);
        expect(providerPosters).toHaveBeenCalledWith(
            'movie',
            expect.arrayContaining([
                'FR - The Odyssey (2026)',
                'The Odyssey [MULTI] (2026)',
            ])
        );
        expect(providerPosters).toHaveBeenCalledTimes(1);
        expect(service.names().get('The Odyssey [MULTI] (2026)')).toBe(
            "L'Odyssée (B)"
        );
        expect(service.names().get(ODYSSEY)).toBe("L'Odyssée (B)");
        expect(written()).toEqual(
            new Map([
                [ODYSSEY, 22],
                [MULTI, 22],
            ])
        );
        expect(service.names().get('FR - Up (2009)')).toBe('Là-haut');
    });

    it('asks a title shown without a TMDB poster with none, as the pass does', async () => {
        providerPosters.mockResolvedValue([
            { title: ODYSSEY, providerPoster: POSTER },
        ]);
        const service = await started();

        await new TmdbMatchService().save(sheet, null);
        await jest.advanceTimersByTimeAsync(0);
        expect(service.names().get(ODYSSEY)).toBe("L'Odyssée (B)");
        // No poster: the namesakes stay tied, as the pass leaves them.
        expect(written().get(MULTI)).toBeNull();
    });

    it('follows two « Automatique » in a row, each with the posters, in order', async () => {
        const service = await started();

        await new TmdbMatchService().save(sheet, null);
        await new TmdbMatchService().save(sheet, null);
        await jest.advanceTimersByTimeAsync(0);
        expect(providerPosters).toHaveBeenCalledTimes(2);
        expect(setTitles).toHaveBeenCalledTimes(2);
        expect(service.names().get(MULTI)).toBe("L'Odyssée (B)");
    });

    it('C. reads no poster for a choice by hand, nor for « Données du fournisseur »', async () => {
        const service = await started();

        await new TmdbMatchService().save(sheet, {
            mode: 'manual',
            tmdbId: 1033462,
            title: "L'Odyssée",
        });
        await jest.advanceTimersByTimeAsync(0);
        expect(service.names().get(MULTI)).toBe("L'Odyssée (Nolan)");
        await new TmdbMatchService().save(sheet, { mode: 'provider' });
        await jest.advanceTimersByTimeAsync(0);
        expect(service.names().get(MULTI)).toBeUndefined();
        expect(setTitles).toHaveBeenCalledTimes(2);
        expect(providerPosters).not.toHaveBeenCalled();
    });

    it('D. follows without the posters when they cannot be read, said once', async () => {
        providerPosters.mockRejectedValue(new Error('worker gone'));
        await started();
        const warn = jest.spyOn(console, 'warn').mockImplementation();

        await expect(
            new TmdbMatchService().save(sheet, null)
        ).resolves.toBeUndefined();
        await jest.advanceTimersByTimeAsync(0);
        expect(setTitles).toHaveBeenCalled();
        expect(warn).toHaveBeenCalledWith(
            expect.stringContaining('[C204 d]'),
            expect.anything()
        );
        expect(warn).toHaveBeenCalledTimes(1);
        // A search without the poster, as before: the namesakes stay tied.
        expect(searchMovie).toHaveBeenCalled();
        expect(written().get(MULTI)).toBeNull();
    });

    const leaves: [string, (service: TmdbCardTitlesService) => void][] = [
        ['stopped', (service) => service.stop()],
        ['put in English', () => language.set('en-US')],
        ['TMDB switched off', () => enabled.set(false)],
    ];
    it.each(leaves)(
        'E. asks TMDB nothing and writes nothing when %s during the reading',
        async (_case, leave) => {
            let answer: (
                rows: { title: string; providerPoster: string }[]
            ) => void = () => undefined;
            providerPosters.mockImplementation(
                () =>
                    new Promise((resolve) => {
                        answer = resolve;
                    })
            );
            const service = await started();

            await new TmdbMatchService().save(sheet, null);
            await jest.advanceTimersByTimeAsync(0);
            expect(providerPosters).toHaveBeenCalled();
            leave(service);
            answer([{ title: ODYSSEY, providerPoster: POSTER }]);
            await jest.advanceTimersByTimeAsync(0);
            expect(setTitles).not.toHaveBeenCalled();
            expect(searchMovie).not.toHaveBeenCalled();
        }
    );

    it('F. follows as before under a main without the call', async () => {
        delete bridge.dbGetTmdbCardProviderPosters;
        await started();
        const warn = jest.spyOn(console, 'warn').mockImplementation();

        await expect(
            new TmdbMatchService().save(sheet, null)
        ).resolves.toBeUndefined();
        await jest.advanceTimersByTimeAsync(0);
        expect(setTitles).toHaveBeenCalled();
        expect(warn).not.toHaveBeenCalled();
        // As before this change: a search without the poster.
        expect(written().get(MULTI)).toBeNull();
    });
});
