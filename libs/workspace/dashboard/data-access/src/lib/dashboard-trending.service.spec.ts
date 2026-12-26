import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
    CatalogTitleMatchService,
    TmdbEnrichmentService,
    announceContentLanguageChange,
} from '@iptvnator/services';
import type { TmdbTrendingEntry } from '@iptvnator/services';
import { XTREAM_CATALOG_CHANGED_EVENT } from '@iptvnator/services/xtream-daily-refresh';
import { hiddenTitleKeysOf } from '@iptvnator/portal/xtream/data-access';
import { CatalogTitleMatch } from '@iptvnator/shared/interfaces';
import { DashboardDataService } from './dashboard-data.service';
import {
    DashboardTrendingService,
    TRENDING_SEARCHED,
    TRENDING_SHOWN,
} from './dashboard-trending.service';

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
    /** The titles hidden by hand from Films or Series. */
    const hidden = signal(hiddenTitleKeysOf([]));
    const data: Pick<
        DashboardDataService,
        'isPresentSource' | 'hiddenTitleKeys'
    > = {
        isPresentSource: (playlistId) => !playlistId || !gone().has(playlistId),
        hiddenTitleKeys: hidden,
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
                        lookUpTitles: matchTitles,
                    },
                },
                { provide: DashboardDataService, useValue: data },
            ],
        });
        return TestBed.inject(DashboardTrendingService);
    }

    beforeEach(() => {
        gone.set(new Set());
        hidden.set(hiddenTitleKeysOf([]));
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

        expect(service.items()).toEqual([]);
    });

    // C486 B (Hugo, 10 Dec 2026 at 15:44: « ne pas les mettre que des films
    // français dans […] tendances de la semaine »): a card he cannot watch
    // opened an empty search; 8 of the 18 at his place on 10 Dec.
    describe('only the titles of the library (C486 B)', () => {
        const numbered = (count: number) =>
            Array.from({ length: count }, (_, index) =>
                entry({
                    tmdbId: index + 1,
                    title: `Title ${index + 1}`,
                    year: 2026,
                    popularity: 100 - index,
                })
            );
        const found = (...numbers: number[]) =>
            numbers.map((n) =>
                match({ queryTitle: `Title ${n}`, xtreamId: n })
            );

        it("searches TMDB's whole weekly page of films and series", async () => {
            const service = createService();

            await service.load();

            expect(getTrendingWeek).toHaveBeenCalledWith(TRENDING_SEARCHED);
            expect(TRENDING_SEARCHED).toBe(40);
        });

        it('leaves out the titles not found, in TMDB order', async () => {
            getTrendingWeek.mockResolvedValue(numbered(5));
            matchTitles.mockResolvedValue(found(4, 2));
            const service = createService();

            await service.load();

            expect(service.items().map((item) => item.title)).toEqual([
                'Title 2',
                'Title 4',
            ]);
            expect(service.items().map((item) => item.match.xtreamId)).toEqual([
                2, 4,
            ]);
        });

        it(`stops at ${TRENDING_SHOWN} cards, the most popular found`, async () => {
            getTrendingWeek.mockResolvedValue(numbered(40));
            // Every odd title is in the library: 20 found.
            const odd = Array.from({ length: 20 }, (_, index) => 2 * index + 1);
            matchTitles.mockResolvedValue(found(...odd));
            const service = createService();

            await service.load();

            expect(TRENDING_SHOWN).toBe(18);
            expect(service.items().map((item) => item.tmdbId)).toEqual(
                odd.slice(0, 18)
            );
        });

        it('gives the place of a deleted account’s card to the next found', async () => {
            getTrendingWeek.mockResolvedValue(numbered(20));
            matchTitles.mockResolvedValue([
                match({
                    queryTitle: 'Title 1',
                    playlistId: 'deleted',
                    xtreamId: 1,
                }),
                ...found(...Array.from({ length: 19 }, (_, i) => i + 2)),
            ]);
            const service = createService();
            await service.load();
            expect(service.items().map((item) => item.tmdbId)).toEqual(
                Array.from({ length: 18 }, (_, i) => i + 1)
            );

            gone.set(new Set(['deleted']));

            expect(service.items().map((item) => item.tmdbId)).toEqual(
                Array.from({ length: 18 }, (_, i) => i + 2)
            );
        });
    });

    // 3R-ACCUEIL-TMDB-TITRE-MASQUE-F3: C77 A took a title hidden by hand
    // off the new additions and the showcase only; this rail showed it again.
    it('gives the place of a title hidden by hand to the next found, until it is shown again', async () => {
        const titles = Array.from({ length: 19 }, (_, i) => `Title ${i + 1}`);
        getTrendingWeek.mockResolvedValue(
            titles.map((title, i) =>
                entry({ tmdbId: i + 1, title, year: 2026 })
            )
        );
        matchTitles.mockResolvedValue(
            titles.map((title, i) =>
                match({
                    queryTitle: title,
                    xtreamId: i + 1,
                    catalogTitle: `FR - ${title} (2026)`,
                })
            )
        );
        const service = createService();
        await service.load();
        const shown = () => service.items().map((item) => item.title);
        expect(shown()).toEqual(titles.slice(0, TRENDING_SHOWN));

        hidden.set(
            hiddenTitleKeysOf([{ type: 'vod', name: 'FR - Title 3 (2026)' }])
        );
        expect(shown()).toEqual(titles.filter((title) => title !== 'Title 3'));

        hidden.set(hiddenTitleKeysOf([]));
        expect(shown()).toEqual(titles.slice(0, TRENDING_SHOWN));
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

        // The Matrix was only in the deleted account: its card leaves.
        gone.set(new Set(['deleted']));
        expect(playlistOf()).toEqual(['kept']);
        expect(service.items().map((item) => item.title)).toEqual(['Dune']);

        // Undo, or a backup bringing it back under its id.
        gone.set(new Set());
        expect(playlistOf()).toEqual(['deleted', 'deleted']);
        expect(getTrendingWeek).toHaveBeenCalledTimes(1);
    });

    // 3R-TENDANCES-TITRE-FR-EN-F5 (Hugo, 10 Dec 2026 at 15:00: « J'ai cliqué
    // sur l'Odyssée et il ne trouve pas le film. Et quand je tape moi-même le
    // nom en anglais, il le trouve. »): his provider names it in English.
    it('finds a card by its original title when the provider names it so', async () => {
        getTrendingWeek.mockResolvedValue([
            entry({
                tmdbId: 1,
                title: "L'Odyssée",
                originalTitle: 'The Odyssey',
                year: 2026,
            }),
            entry(),
        ]);
        matchTitles.mockResolvedValue([
            match({ queryTitle: 'The Odyssey', xtreamId: 2026 }),
            match(),
        ]);
        const service = createService();

        await service.load();

        expect(matchTitles).toHaveBeenCalledWith([
            "L'Odyssée",
            'The Odyssey',
            'The Matrix',
        ]);
        expect(service.items().map((item) => item.match?.xtreamId)).toEqual([
            2026, 42,
        ]);
        // The card keeps TMDB's title in the app's language.
        expect(service.items()[0].title).toBe("L'Odyssée");
    });

    it("keeps the row of the title in the app's language when both find one", async () => {
        getTrendingWeek.mockResolvedValue([
            entry({
                title: 'Englouti',
                originalTitle: 'Whalefall',
                year: 2026,
            }),
        ]);
        matchTitles.mockResolvedValue([
            match({ queryTitle: 'Whalefall', xtreamId: 1 }),
            match({ queryTitle: 'Englouti', xtreamId: 2 }),
        ]);
        const service = createService();

        await service.load();

        expect(service.items()[0].match?.xtreamId).toBe(2);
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
        expect(service.items()).toEqual([]);

        await service.load();
        expect(matchTitles).toHaveBeenCalledTimes(2);
    });

    // 3.51: on a first launch, the phone app's lists come after its Home.
    it('in the phone app, matches again once new lists are kept; never on the PC', async () => {
        const app = globalThis as { AuroraPhone?: unknown };
        const listsCome = () =>
            window.dispatchEvent(new Event(XTREAM_CATALOG_CHANGED_EVENT));
        matchTitles.mockResolvedValueOnce([]);
        const service = createService();
        await service.load();
        listsCome();
        await service.load();
        expect(matchTitles).toHaveBeenCalledTimes(1);

        app.AuroraPhone = { tell: jest.fn() };
        listsCome();
        delete app.AuroraPhone;
        await service.load();
        await service.load();
        expect(matchTitles).toHaveBeenCalledTimes(2);
        expect(service.items()).toHaveLength(1);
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
        expect(service.items()).toEqual([]);
    });

    it('says it failed and may be asked again, TMDB silent or the library not read', async () => {
        getTrendingWeek.mockResolvedValueOnce([]);
        const service = createService();

        // The Home left, then opened again while it runs: both are told.
        await expect(
            Promise.all([service.load(), service.load()])
        ).resolves.toEqual(['failed', 'failed']);
        expect(service.items()).toEqual([]);

        // Before, a library not read hid the row until the app restarted.
        matchTitles.mockResolvedValueOnce(null);
        const retry = service.load(true);
        expect(service.loading()).toBe(false);
        await expect(retry).resolves.toBe('failed');
        expect(service.items()).toEqual([]);

        await expect(service.load(true)).resolves.toBeUndefined();
        expect(getTrendingWeek).toHaveBeenCalledTimes(3);
        expect(service.items()).toHaveLength(1);
    });
});
