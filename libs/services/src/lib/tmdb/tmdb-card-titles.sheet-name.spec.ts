import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TmdbApiService } from './tmdb-api.service';
import { TmdbCacheService } from './tmdb-cache.service';
import { TmdbCardNamesTick } from './tmdb-card-names-tick';
import { TmdbCardTitlesService } from './tmdb-card-titles.service';
import { TmdbRuntimeService } from './tmdb-runtime.service';
import { tellTmdbSheetName } from './tmdb-sheet-names';
import { tellTmdbTitleChoice } from './tmdb-title-choice';

// 3R-RECHERCHE-NOM-FR-FICHE-F5 (C419 A; Hugo, 8 Dec 2026 at 22:05: « pk c'est
// ecrit venimeuses sur la fiche mais le nom du titre est crawlers donc en
// anglais et quand je cherche venimeuses je ne trouve pas » ; 22:16 : « le
// defaut en lien avec crawler corrige le mtn , car il se peut que d'autre
// films ou serie soient touche »): a sheet that reads TMDB's French name of
// a match its cards do not wear names them at once — the card and the
// search —, with nothing more asked of TMDB.
describe('TmdbCardTitlesService — a sheet’s French name (C419 A)', () => {
    const CRAWLERS = 'FR - Crawlers (2026)';
    const SHEET = {
        id: 1376400,
        title: 'Venimeuses',
        original_title: 'Crawlers',
    };
    const enabled = signal(true);
    const language = signal('fr-FR');
    let bridge: {
        dbGetTmdbCardTitles: jest.Mock;
        dbGetTmdbCardTitleCandidates: jest.Mock;
        dbSetTmdbCardTitles: jest.Mock;
        dbGetTmdbCardTitlesOfMatch?: jest.Mock;
        tmdbCardTitlesStartMs: number;
    };
    let searchMovie: jest.Mock;

    async function started(): Promise<{
        service: TmdbCardTitlesService;
        tick: TmdbCardNamesTick;
    }> {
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
                        getMovieSummary: jest.fn(),
                        getTvAiring: jest.fn(),
                    },
                },
                {
                    provide: TmdbCacheService,
                    useValue: { clears: signal(0) },
                },
            ],
        });
        const service = TestBed.inject(TmdbCardTitlesService);
        const tick = TestBed.inject(TmdbCardNamesTick);
        TestBed.tick();
        service.start();
        await jest.advanceTimersByTimeAsync(0);
        TestBed.tick();
        return { service, tick };
    }

    /** The sheet of Crawlers read, its writes over. */
    async function sheetRead(
        page: Parameters<typeof tellTmdbSheetName>[2] = SHEET,
        sheetLanguage = 'fr-FR',
        title = CRAWLERS
    ): Promise<void> {
        tellTmdbSheetName('movie', title, page, sheetLanguage);
        await jest.advanceTimersByTimeAsync(0);
        TestBed.tick();
    }

    beforeEach(() => {
        jest.useFakeTimers();
        enabled.set(true);
        language.set('fr-FR');
        searchMovie = jest.fn(async () => []);
        bridge = {
            dbGetTmdbCardTitles: jest
                .fn()
                .mockResolvedValue([['FR - Up (2009)', 'Là-haut']]),
            dbGetTmdbCardTitleCandidates: jest.fn(async () => []),
            dbSetTmdbCardTitles: jest.fn(
                async (_language: string, verdicts: unknown[]) => ({
                    success: true,
                    saved: verdicts.length,
                })
            ),
            dbGetTmdbCardTitlesOfMatch: jest.fn(async () => [
                CRAWLERS,
                'Crawlers (2026)',
            ]),
            // No pass of its own: the sheet alone names the cards.
            tmdbCardTitlesStartMs: -1,
        };
        (window as unknown as { electron: unknown }).electron = bridge;
    });

    afterEach(() => {
        TestBed.resetTestingModule();
        delete (window as unknown as { electron?: unknown }).electron;
        jest.useRealTimers();
    });

    it('names every unnamed copy of the match at once, for the cards and the search', async () => {
        const { service, tick } = await started();
        await sheetRead();

        expect(bridge.dbGetTmdbCardTitlesOfMatch).toHaveBeenCalledWith(
            'fr-FR',
            'movie',
            1376400
        );
        expect(bridge.dbSetTmdbCardTitles).toHaveBeenCalledWith('fr-FR', [
            {
                title: CRAWLERS,
                type: 'movie',
                tmdbId: 1376400,
                name: 'Venimeuses',
            },
            {
                title: 'Crawlers (2026)',
                type: 'movie',
                tmdbId: 1376400,
                name: 'Venimeuses',
            },
        ]);
        expect(service.names().get(CRAWLERS)).toBe('Venimeuses');
        expect(service.names().get('Crawlers (2026)')).toBe('Venimeuses');
        // The grids sort again once; nothing was asked of TMDB.
        expect(tick.version()).toBe(2);
        expect(searchMovie).not.toHaveBeenCalled();
    });

    it('reads the base once per match and session', async () => {
        await started();
        await sheetRead();
        await sheetRead({ ...SHEET }, 'fr-FR', 'Crawlers (2026)');
        expect(bridge.dbGetTmdbCardTitlesOfMatch).toHaveBeenCalledTimes(1);
    });

    it('asks nothing when the card already wears a name, or the sheet brings none to wear', async () => {
        bridge.dbGetTmdbCardTitles.mockResolvedValue([
            [CRAWLERS, 'Venimeuses'],
        ]);
        await started();
        await sheetRead();
        // TMDB's French name is the provider's own: nothing to wear.
        await sheetRead(
            { ...SHEET, id: 2, title: 'Autre' },
            'fr-FR',
            'FR - Autre (2026)'
        );
        expect(bridge.dbGetTmdbCardTitlesOfMatch).not.toHaveBeenCalled();
        expect(bridge.dbSetTmdbCardTitles).not.toHaveBeenCalled();
    });

    it('asks nothing for a sheet read in English, TMDB off or the app in English', async () => {
        await started();
        await sheetRead(SHEET, 'en-US');
        enabled.set(false);
        TestBed.tick();
        await sheetRead();
        enabled.set(true);
        language.set('en-US');
        TestBed.tick();
        await sheetRead();
        expect(bridge.dbGetTmdbCardTitlesOfMatch).not.toHaveBeenCalled();
    });

    it('writes nothing when no copy is left without a name', async () => {
        bridge.dbGetTmdbCardTitlesOfMatch?.mockResolvedValue([]);
        const { tick } = await started();
        await sheetRead();
        expect(bridge.dbSetTmdbCardTitles).not.toHaveBeenCalled();
        expect(tick.version()).toBe(1);
    });

    it('asks again at the next sheet after a failed read', async () => {
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => {
            /* the sheet's name is left to the pass */
        });
        bridge.dbGetTmdbCardTitlesOfMatch?.mockRejectedValueOnce(
            new Error('base closed')
        );
        const { service } = await started();
        await sheetRead();
        expect(service.names().has(CRAWLERS)).toBe(false);
        await sheetRead();
        warn.mockRestore();
        expect(bridge.dbGetTmdbCardTitlesOfMatch).toHaveBeenCalledTimes(2);
        expect(service.names().get(CRAWLERS)).toBe('Venimeuses');
    });

    // The follower loads with the first sheet heard, not at the app's start
    // (the start's bytes, 9 Dec 2026): a chunk that did not load is asked again.
    it('a follower that did not load (its chunk): the next sheet heard loads it again', async () => {
        let loads = 0;
        jest.doMock('./tmdb-sheet-name-follower', () => {
            loads++;
            if (loads === 1) throw new Error('ChunkLoadError');
            return jest.requireActual('./tmdb-sheet-name-follower');
        });
        try {
            const { service } = await started();
            await sheetRead();
            expect(loads).toBe(1);
            expect(service.names().has(CRAWLERS)).toBe(false);

            await sheetRead();
            expect(loads).toBe(2);
            expect(service.names().get(CRAWLERS)).toBe('Venimeuses');
        } finally {
            jest.dontMock('./tmdb-sheet-name-follower');
        }
    });

    it('writes after a sheet’s choice told before it', async () => {
        const order: string[] = [];
        bridge.dbSetTmdbCardTitles.mockImplementation(
            async (_language: string, verdicts: { title: string }[]) => {
                order.push(verdicts.map((verdict) => verdict.title).join());
                return { success: true, saved: verdicts.length };
            }
        );
        await started();
        tellTmdbTitleChoice({
            mediaType: 'movie',
            title: 'FR - Up (2009)',
            choice: null,
        });
        await sheetRead();
        await jest.advanceTimersByTimeAsync(1_000);
        expect(order[order.length - 1]).toBe(`${CRAWLERS},Crawlers (2026)`);
        expect(order[0]).not.toContain(CRAWLERS);
    });

    it('hears nothing more once stopped, nor without the bridge’s reading', async () => {
        const { service } = await started();
        service.stop();
        await sheetRead();
        expect(bridge.dbGetTmdbCardTitlesOfMatch).not.toHaveBeenCalled();

        TestBed.resetTestingModule();
        delete bridge.dbGetTmdbCardTitlesOfMatch;
        await started();
        await sheetRead();
        expect(bridge.dbSetTmdbCardTitles).not.toHaveBeenCalled();
    });
});
