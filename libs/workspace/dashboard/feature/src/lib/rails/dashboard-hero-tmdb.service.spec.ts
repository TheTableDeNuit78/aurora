import { computed } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
    TmdbEnrichmentService,
    tellTmdbTitleChoice,
    tmdbMatchTitleKey,
    type TmdbMatchChoice,
} from '@iptvnator/services';
import {
    DashboardHeroTmdbItem,
    DashboardHeroTmdbService,
} from './dashboard-hero-tmdb.service';

describe('DashboardHeroTmdbService', () => {
    const tvDetails = {
        id: 100,
        backdrop_path: '/serial.jpg',
        vote_average: 7.4,
        vote_count: 12,
        genres: [
            { id: 1, name: 'Drama' },
            { id: 2, name: 'Comedy' },
        ],
    };

    /**
     * A Stalker recently-viewed entry as stored after the detail view merged
     * TMDB into it: an embedded-VOD series, so the activity row is typed
     * 'movie' while TMDB knows it as a show.
     */
    const stalkerItem: DashboardHeroTmdbItem = {
        title: 'Холод (10 серий)',
        type: 'movie',
        stalker_item: {
            id: '17573',
            category_id: '7',
            series: [1, 2, 3],
            title: 'Холод (10 серий)',
            info: {
                name: 'Холод (10 серий)',
                o_name: 'Kholod',
                releasedate: '2026',
                tmdb_id: 318354,
            },
        },
    } as unknown as DashboardHeroTmdbItem;

    /** A plain VOD entry: nothing marks it as a series, so it leads with movie */
    const plainVodItem = {
        title: 'The Matrix',
        type: 'movie',
        stalker_item: {
            id: '42',
            category_id: 'vod',
            title: 'The Matrix',
            info: {
                name: 'The Matrix',
                releasedate: '1999-03-31',
                tmdb_id: 603,
            },
        },
    } as unknown as DashboardHeroTmdbItem;

    let isEnabled: jest.Mock;
    let language: jest.Mock;
    let enrichMovie: jest.Mock;
    let enrichTv: jest.Mock;
    let getDetailsForMatch: jest.Mock;

    function createService(): DashboardHeroTmdbService {
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: TmdbEnrichmentService,
                    useValue: {
                        isEnabled,
                        language,
                        enrichMovie,
                        enrichTv,
                        getDetailsForMatch,
                    },
                },
            ],
        });
        return TestBed.inject(DashboardHeroTmdbService);
    }

    beforeEach(() => {
        isEnabled = jest.fn().mockReturnValue(true);
        language = jest.fn().mockReturnValue('en-US');
        enrichMovie = jest.fn().mockResolvedValue(null);
        enrichTv = jest.fn().mockResolvedValue(tvDetails);
        getDetailsForMatch = jest.fn().mockResolvedValue(null);
    });

    it('returns null when TMDB is disabled or the item is live', async () => {
        isEnabled.mockReturnValue(false);
        const service = createService();
        await expect(
            service.getExtras({ title: 'X', type: 'movie' })
        ).resolves.toBeNull();

        isEnabled.mockReturnValue(true);
        await expect(
            service.getExtras({ title: 'X', type: 'live' })
        ).resolves.toBeNull();
        expect(enrichMovie).not.toHaveBeenCalled();
    });

    it('maps the backdrop, rating, genres, overview and year for the slide', async () => {
        enrichTv.mockResolvedValue({
            ...tvDetails,
            genres: [
                { id: 1, name: 'Drama' },
                { id: 2, name: 'Comedy' },
                { id: 3, name: 'Crime' },
            ],
            overview: '  A pharmacist enters big business.  ',
            first_air_date: '2024-11-18',
        });
        const service = createService();

        await expect(
            service.getExtras({ title: 'Big Pharma', type: 'series' })
        ).resolves.toEqual({
            backdropUrl: expect.stringContaining('/serial.jpg'),
            textlessBackdropUrl: null,
            rating: '7.4',
            genres: ['Drama', 'Comedy'],
            overview: 'A pharmacist enters big business.',
            year: 2024,
        });
    });

    // The old Aurora's showcase wrote "4K · 1 h 52": a film's running time,
    // from TMDB; a series gives none, nor a film TMDB times at 0.
    it('maps a film running time in whole minutes, and only a film’s', async () => {
        enrichMovie.mockResolvedValue({ ...tvDetails, id: 300, runtime: 112 });
        const service = createService();
        await expect(
            service.getExtras({ title: 'Heat', type: 'movie' })
        ).resolves.toMatchObject({ runtimeMinutes: 112 });

        enrichMovie.mockResolvedValue({ ...tvDetails, id: 301, runtime: 0 });
        const untimed = await service.getExtras({
            title: 'Untimed',
            type: 'movie',
        });
        expect(untimed).not.toHaveProperty('runtimeMinutes');
    });

    it('maps the wide image with no text on it apart from the backdrop', async () => {
        enrichTv.mockResolvedValue({
            ...tvDetails,
            textless_backdrop_path: '/plain.jpg',
        });
        const extras = await createService().getExtras({
            title: 'Big Pharma',
            type: 'series',
        });

        expect(extras?.textlessBackdropUrl).toEqual(
            expect.stringMatching(/\/plain\.jpg$/)
        );
        expect(extras?.backdropUrl).toEqual(
            expect.stringContaining('/serial.jpg')
        );
    });

    it('loads the extras again for another TMDB language', async () => {
        const service = createService();
        const item: DashboardHeroTmdbItem = { title: 'Serial', type: 'series' };

        await service.getExtras(item);
        const englishKey = service.keyFor(item);
        await service.getExtras(item);
        expect(enrichTv).toHaveBeenCalledTimes(1);

        language.mockReturnValue('ru-RU');
        expect(service.keyFor(item)).not.toBe(englishKey);
        await service.getExtras(item);
        expect(enrichTv).toHaveBeenCalledTimes(2);
    });

    // DEFAUT-VITRINE-CHOIX-TMDB-F2: the showcase kept the wrong show's image,
    // plot and rating once he had put it right on its sheet.
    it('follows his choice on the sheet at once, and « Automatique » back', async () => {
        const choose = (choice: TmdbMatchChoice | null) => {
            const key = tmdbMatchTitleKey('tv', 'Serial') as string;
            if (choice) localStorage.setItem(key, JSON.stringify(choice));
            else localStorage.removeItem(key);
            tellTmdbTitleChoice({
                mediaType: 'tv',
                title: 'Serial',
                choice,
            });
        };
        const service = createService();
        const item: DashboardHeroTmdbItem = { title: 'Serial', type: 'series' };
        const key = computed(() => service.keyFor(item));
        const automatic = key();
        await service.getExtras(item);

        choose({ mode: 'manual', tmdbId: 76479, title: 'Serial' });
        expect(key()).not.toBe(automatic);
        // Its page not read before the click: no answer, the click asks again.
        await expect(service.getExtrasAhead(item)).resolves.toBeNull();
        expect(service.answers.has(key())).toBe(false);
        getDetailsForMatch.mockResolvedValue({
            ...tvDetails,
            backdrop_path: '/his.jpg',
        });
        const his = await service.getExtras(item);
        expect(his?.backdropUrl).toContain('/his.jpg');
        expect(getDetailsForMatch).toHaveBeenCalledWith('tv', 76479);

        choose({ mode: 'provider' });
        await expect(service.getExtras(item)).resolves.toBeNull();

        choose(null);
        expect(key()).toBe(automatic);
        const back = await service.getExtras(item);
        expect(back?.backdropUrl).toContain('/serial.jpg');
        expect(enrichTv).toHaveBeenCalledTimes(1);
    });

    it('reports a missing overview and year as null', async () => {
        const service = createService();

        const extras = await service.getExtras({
            title: 'No plot',
            type: 'series',
        });

        expect(extras?.overview).toBeNull();
        expect(extras?.year).toBeNull();
    });

    it('falls back to a TV lookup for movie-typed items without a movie match', async () => {
        const service = createService();

        const extras = await service.getExtras({
            title: 'Между нами химия (8 серий)',
            type: 'movie',
        });

        expect(enrichMovie).toHaveBeenCalledTimes(1);
        expect(enrichTv).toHaveBeenCalledTimes(1);
        expect(extras?.backdropUrl).toContain('/serial.jpg');
        expect(extras?.rating).toBe('7.4');
        expect(extras?.genres).toEqual(['Drama', 'Comedy']);
    });

    it('does not retry a catalog-classified Xtream movie as TV', async () => {
        // The Xtream catalog files movies and series apart, so 'movie'
        // there is evidence rather than the ambiguous default.
        enrichMovie.mockResolvedValue(null);
        const service = createService();

        await service.getExtras({
            title: 'Fargo',
            type: 'movie',
            source: 'xtream',
        } as DashboardHeroTmdbItem);

        expect(enrichTv).not.toHaveBeenCalled();
    });

    it('keys the lookup by the whole attempt sequence', async () => {
        // Same title/type/year, different retry policy: one falls back to
        // tv, the other does not, so the memo must not treat them as one.
        const service = createService();
        const ambiguous = { title: 'Fargo', type: 'movie' } as const;
        const catalogClassified = {
            ...ambiguous,
            source: 'xtream',
        } as DashboardHeroTmdbItem;

        expect(service.keyFor(ambiguous)).not.toBe(
            service.keyFor(catalogClassified)
        );
    });

    it('does not retry a series-typed item as a movie', async () => {
        // 'movie' is the answer every row falls back to, so it earns a
        // retry; 'tv' is only reached on positive evidence and must not be
        // traded for a same-titled film — the gate cannot tell an
        // adaptation sharing its show's name and year from the show itself.
        enrichTv.mockResolvedValue(null);
        const service = createService();

        await expect(
            service.getExtras({ title: 'Fargo', type: 'series' })
        ).resolves.toBeNull();
        expect(enrichMovie).not.toHaveBeenCalled();
    });

    it('does not retry as TV when the movie lookup succeeds', async () => {
        enrichMovie.mockResolvedValue({ ...tvDetails, id: 200 });
        const service = createService();

        await service.getExtras({ title: 'Heat', type: 'movie' });

        expect(enrichTv).not.toHaveBeenCalled();
    });

    it('memoizes results per lookup identity', async () => {
        const service = createService();

        const boys = { title: 'The Boys', type: 'series' } as const;
        const asked = service.getExtras(boys);
        expect(service.answers.size).toBe(0);
        const extras = await asked;
        await service.getExtras(boys);

        expect(enrichTv).toHaveBeenCalledTimes(1);
        // What a showcase opened again starts from.
        expect([...service.answers]).toEqual([[service.keyFor(boys), extras]]);
    });

    // 5-FILMS-5E-VIGNETTE-APRES-LES-AUTRES-F6: forgotten, a title TMDB does
    // not know held a place of the showcase after the click, until TMDB had
    // said so again; the thumbnail that took it came after the four others.
    it('keeps « nothing » heard before the click: TMDB does not know the title', async () => {
        enrichTv.mockResolvedValue(null);
        const service = createService();
        const unknown = { title: 'Vengeance', type: 'series' } as const;

        await expect(service.getExtrasAhead(unknown)).resolves.toBeNull();
        expect([...service.answers]).toEqual([[service.keyFor(unknown), null]]);
        await expect(service.getExtras(unknown)).resolves.toBeNull();
        expect(enrichTv).toHaveBeenCalledTimes(1);
    });

    // 5-FILMS-VITRINE-PRETE-AVANT-LE-CLIC-F8: with the line down, what comes
    // back is « nothing » too.
    it.each<[string, (query: { onUnanswered?: () => void }) => Promise<null>]>([
        [
            'TMDB out of reach',
            async ({ onUnanswered }) => {
                onUnanswered?.();
                return null;
            },
        ],
        ['a request that breaks', () => Promise.reject(new Error('broken'))],
    ])('leaves the click to ask again: %s before it', async (_, ask) => {
        jest.spyOn(console, 'warn').mockImplementation();
        enrichTv.mockImplementationOnce(ask);
        const service = createService();
        const boys = { title: 'The Boys', type: 'series' } as const;

        await expect(service.getExtrasAhead(boys)).resolves.toBeNull();
        await expect(service.getExtrasAhead(boys)).resolves.toBeNull();
        expect(enrichTv).toHaveBeenCalledTimes(1);
        expect(service.answers.size).toBe(0);

        const extras = await service.getExtras(boys);
        expect(extras?.rating).toBe('7.4');
        await expect(service.getExtrasAhead(boys)).resolves.toBe(extras);
        expect(enrichTv).toHaveBeenCalledTimes(2);
    });

    // DEFAUT-IMAGES-PAS-REVENUES-AVEC-INTERNET-F7: « nothing » heard
    // during a cut was TMDB's answer until the app was closed.
    it('asks again, the network back, for a title its absence left with nothing', async () => {
        const onLine = jest.spyOn(navigator, 'onLine', 'get');
        const network = (there: boolean) => {
            onLine.mockReturnValue(there);
            window.dispatchEvent(new Event(there ? 'online' : 'offline'));
            TestBed.tick();
        };
        enrichTv.mockResolvedValueOnce(null);
        const service = createService();
        const boys = { title: 'The Boys', type: 'series' } as const;
        const key = service.keyFor(boys);

        network(false);
        await expect(service.getExtras(boys)).resolves.toBeNull();
        expect(service.keyFor(boys)).toBe(key);

        network(true);
        expect(service.keyFor(boys)).not.toBe(key);
        const extras = await service.getExtras(boys);
        expect(extras?.rating).toBe('7.4');
        await service.getExtras(boys);
        expect(enrichTv).toHaveBeenCalledTimes(2);
        onLine.mockRestore();
    });

    describe('stalker items', () => {
        it('queries with the year, original title and id the detail view used', async () => {
            // Without these the search runs on the title alone, and the
            // confidence gate rejects any title TMDB knows more than once.
            const service = createService();

            const extras = await service.getExtras(stalkerItem);

            expect(enrichMovie).not.toHaveBeenCalled();
            expect(enrichTv).toHaveBeenCalledWith({
                title: 'Холод (10 серий)',
                originalTitle: 'Kholod',
                tmdbId: 318354,
                year: 2026,
                onUnanswered: expect.any(Function),
            });
            expect(extras?.backdropUrl).toContain('/serial.jpg');
        });

        it('uses a stored id for the lookup and stops retrying once it has one', async () => {
            // A Stalker `info.tmdb_id` is never a provider claim — its only
            // source is a match this app already gated, under this very
            // media type — so 'movie' is no longer the ambiguous default
            // the TV retry exists for.
            enrichMovie.mockResolvedValue(null);
            const service = createService();

            await service.getExtras(plainVodItem);

            expect(enrichMovie).toHaveBeenCalledWith(
                expect.objectContaining({ tmdbId: 603, year: 1999 })
            );
            expect(enrichTv).not.toHaveBeenCalled();
        });

        it('retries an id-less entry as TV, carrying no id across', async () => {
            // /movie/<tv id> resolves to an unrelated film, so the retry
            // never carries one — the case that can still reach it is an
            // entry whose media type nothing has confirmed.
            enrichMovie.mockResolvedValue(null);
            const service = createService();

            await service.getExtras({
                title: 'Холод',
                type: 'movie',
                stalker_item: {
                    id: '77',
                    category_id: 'vclub',
                    info: { name: 'Холод', releasedate: '2026' },
                },
            } as unknown as DashboardHeroTmdbItem);

            expect(enrichTv).toHaveBeenCalledWith(
                expect.objectContaining({ tmdbId: undefined, year: 2026 })
            );
        });

        it('does not retry a series as a movie', async () => {
            enrichTv.mockResolvedValue(null);
            const service = createService();

            await expect(service.getExtras(stalkerItem)).resolves.toBeNull();
            expect(enrichMovie).not.toHaveBeenCalled();
        });

        it('does not search for an entry that has no usable name', async () => {
            const service = createService();

            await expect(
                service.getExtras({
                    title: 'Unknown',
                    type: 'movie',
                    stalker_item: { id: '1' },
                } as unknown as DashboardHeroTmdbItem)
            ).resolves.toBeNull();
            expect(enrichMovie).not.toHaveBeenCalled();
            expect(enrichTv).not.toHaveBeenCalled();
        });

        it('keys same-titled items apart by the facts behind them', async () => {
            const service = createService();
            const remake = {
                ...stalkerItem,
                stalker_item: {
                    ...(stalkerItem.stalker_item as object),
                    info: {
                        name: 'Холод (10 серий)',
                        releasedate: '1984',
                    },
                },
            } as DashboardHeroTmdbItem;

            expect(service.keyFor(stalkerItem)).not.toBe(
                service.keyFor(remake)
            );

            await service.getExtras(stalkerItem);
            await service.getExtras(remake);

            expect(enrichTv).toHaveBeenCalledTimes(2);
        });
    });
});
