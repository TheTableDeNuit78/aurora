import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
    CatalogTitleMatchService,
    TmdbEnrichmentService,
    announceContentLanguageChange,
} from '@iptvnator/services';
import type { TmdbTrendingEntry } from '@iptvnator/services';
import { CatalogTitleMatch } from '@iptvnator/shared/interfaces';
import { DashboardDataService } from './dashboard-data.service';
import { DashboardTrendingService } from './dashboard-trending.service';

describe('DashboardTrendingService', () => {
    const entry = (
        overrides: Partial<TmdbTrendingEntry> = {}
    ): TmdbTrendingEntry => ({
        tmdbId: 603,
        mediaType: 'movie',
        title: 'The Matrix',
        year: 1999,
        posterUrl: null,
        rating: '8.2',
        popularity: 100,
        ...overrides,
    });

    const match = (
        overrides: Partial<CatalogTitleMatch> = {}
    ): CatalogTitleMatch => ({
        queryTitle: 'The Matrix',
        playlistId: 'pl-1',
        playlistName: 'My Portal',
        categoryId: 7,
        xtreamId: 42,
        type: 'movie',
        trailingYear: null,
        ...overrides,
    });

    let getTrendingWeek: jest.Mock;
    let matchTitles: jest.Mock;
    let isEnabled: jest.Mock;
    /** The accounts being deleted, or gone (3B-SUPPR-COMPTE-RAILS). */
    const gone = signal<ReadonlySet<string>>(new Set());
    const data: Pick<DashboardDataService, 'isPresentSource'> = {
        isPresentSource: (playlistId) => !playlistId || !gone().has(playlistId),
    };

    function createService(
        options: { matchingAvailable?: boolean } = {}
    ): DashboardTrendingService {
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: TmdbEnrichmentService,
                    useValue: { isEnabled, getTrendingWeek },
                },
                {
                    provide: CatalogTitleMatchService,
                    useValue: {
                        isAvailable: options.matchingAvailable ?? true,
                        matchTitles,
                    },
                },
                { provide: DashboardDataService, useValue: data },
            ],
        });
        return TestBed.inject(DashboardTrendingService);
    }

    beforeEach(() => {
        gone.set(new Set());
        isEnabled = jest.fn().mockReturnValue(true);
        getTrendingWeek = jest.fn().mockResolvedValue([entry()]);
        matchTitles = jest.fn().mockResolvedValue([match()]);
    });

    it('does nothing when TMDB is disabled', async () => {
        isEnabled.mockReturnValue(false);
        const service = createService();

        await service.load();

        expect(getTrendingWeek).not.toHaveBeenCalled();
        expect(service.items()).toEqual([]);
    });

    it('does nothing without the Electron title matcher (PWA)', async () => {
        const service = createService({ matchingAvailable: false });

        await service.load();

        expect(getTrendingWeek).not.toHaveBeenCalled();
    });

    it('attaches library matches to trending entries', async () => {
        const service = createService();

        await service.load();

        expect(service.items()).toHaveLength(1);
        expect(service.items()[0].match?.playlistName).toBe('My Portal');
        expect(service.loading()).toBe(false);
    });

    // The parental lock left Aurora (Hugo, 17 Nov 2026 at 03:19): no match
    // is withheld on read, so the two relock tests left with it.

    it('rejects year-incompatible base-tier matches', async () => {
        getTrendingWeek.mockResolvedValue([
            entry({ title: 'Blade Runner', year: 1982 }),
        ]);
        matchTitles.mockResolvedValue([
            match({ queryTitle: 'Blade Runner', trailingYear: 2049 }),
        ]);
        const service = createService();

        await service.load();

        expect(service.items()[0].match).toBeNull();
    });

    it('picks the year-compatible row when the catalog holds several', async () => {
        // Two year-stripped rows share one key; the wrong one arrives
        // first. Collapsing before the year check would discard the right
        // one and render the card as "not in your library".
        getTrendingWeek.mockResolvedValue([
            entry({ title: 'Dune', year: 2021 }),
        ]);
        matchTitles.mockResolvedValue([
            match({ queryTitle: 'Dune', trailingYear: 1984, xtreamId: 84 }),
            match({ queryTitle: 'Dune', trailingYear: 2021, xtreamId: 21 }),
        ]);
        const service = createService();

        await service.load();

        expect(service.items()[0].match?.xtreamId).toBe(21);
    });

    // 3B-SUPPR-COMPTE-RAILS (Hugo, 3 Dec 2026 at 21:36: « fait le truc pas
    // fait »): the trending list loads once a session, so a deleted
    // account's match stayed, its card leading to an account gone.
    it('lets go of the match in an account being deleted at once, for another account or none', async () => {
        getTrendingWeek.mockResolvedValue([
            entry(),
            entry({ tmdbId: 438631, title: 'Dune', year: 2021 }),
        ]);
        matchTitles.mockResolvedValue([
            match({ playlistId: 'deleted', playlistName: 'Deleted' }),
            match({ queryTitle: 'Dune', playlistId: 'deleted', xtreamId: 7 }),
            match({ queryTitle: 'Dune', playlistId: 'kept', xtreamId: 8 }),
        ]);
        const service = createService();
        await service.load();
        const playlistOf = () =>
            service.items().map((item) => item.match?.playlistId ?? null);
        expect(playlistOf()).toEqual(['deleted', 'deleted']);

        gone.set(new Set(['deleted']));
        expect(playlistOf()).toEqual([null, 'kept']);
        expect(service.items().map((item) => item.title)).toEqual([
            'The Matrix',
            'Dune',
        ]);

        // Undo, or a backup bringing it back under its id.
        gone.set(new Set());
        expect(playlistOf()).toEqual(['deleted', 'deleted']);
        expect(getTrendingWeek).toHaveBeenCalledTimes(1);
    });

    it('loads only once per session after a successful load', async () => {
        const service = createService();

        await service.load();
        await service.load();

        expect(getTrendingWeek).toHaveBeenCalledTimes(1);
    });

    // Hugo, 17 Nov 2026 at 20:28-20:30: a title only in German is not "in
    // your library" with French only on, and the change shows at once.
    it('matches the library again when "French content only" changes', async () => {
        const service = createService();
        await service.load();
        expect(service.items()[0].match?.playlistName).toBe('My Portal');

        matchTitles.mockResolvedValue([]);
        announceContentLanguageChange();
        await service.load();
        expect(matchTitles).toHaveBeenCalledTimes(2);
        expect(service.items()[0].match).toBeNull();

        await service.load();
        expect(matchTitles).toHaveBeenCalledTimes(2);
    });

    it('loads again when the option changed while a load ran', async () => {
        let answer: (entries: TmdbTrendingEntry[]) => void = () => undefined;
        getTrendingWeek.mockReturnValueOnce(
            new Promise<TmdbTrendingEntry[]>((resolve) => (answer = resolve))
        );
        const service = createService();
        const running = service.load();

        announceContentLanguageChange();
        matchTitles.mockResolvedValue([]);
        answer([entry()]);
        await running;
        await new Promise((resolve) => setTimeout(resolve, 0));

        expect(matchTitles).toHaveBeenCalledTimes(2);
        expect(service.items()[0].match).toBeNull();
    });

    it('retries on the next visit when the first load came back empty', async () => {
        getTrendingWeek.mockResolvedValueOnce([]);
        const service = createService();

        await service.load();
        expect(service.items()).toEqual([]);

        await service.load();
        expect(getTrendingWeek).toHaveBeenCalledTimes(2);
        expect(service.items()).toHaveLength(1);
    });
});
