import { Injector, runInInjectionContext } from '@angular/core';
import { TmdbApiError, TmdbApiService } from './tmdb-api.service';
import { TmdbCacheService } from './tmdb-cache.service';
import { TmdbCollectionService } from './tmdb-collection.service';
import { TmdbEnrichmentService } from './tmdb-enrichment.service';
import { TmdbIdResolverService } from './tmdb-id-resolver.service';
import { TmdbPeopleService } from './tmdb-people.service';
import { TmdbPersonService } from './tmdb-person.service';
import { TmdbRuntimeService } from './tmdb-runtime.service';
import { TmdbSeasonService } from './tmdb-season.service';
import { TmdbTrendingService } from './tmdb-trending.service';
import { TmdbMovieDetails } from './tmdb.types';
import { TmdbMatchService, type TmdbMatchIdentity } from './tmdb-match.service';
import { onTmdbSheetName, type TmdbSheetNameHeard } from './tmdb-sheet-names';

/**
 * Regression coverage for provider-supplied `tmdb_id` handling. Panels
 * ship dead and stale ids; before this, a dead one short-circuited the
 * title search (leaving the item permanently unenriched) and a stale one
 * silently rendered another film's metadata.
 */
describe('TmdbEnrichmentService — provider tmdb_id handling', () => {
    const matrix: TmdbMovieDetails = {
        id: 900001,
        title: 'Synthetic Movie Alpha',
        original_title: 'Synthetic Movie Alpha',
        overview: 'Plot',
        videos: { results: [{ key: 'k', site: 'YouTube', type: 'Trailer' }] },
    };
    const unrelated: TmdbMovieDetails = {
        id: 999,
        title: 'Completely Different Film',
        original_title: 'Completely Different Film',
        release_date: '1979-12-14',
        overview: 'Other plot',
        videos: { results: [{ key: 'x', site: 'YouTube', type: 'Trailer' }] },
    };

    let getMovieDetails: jest.Mock;
    let getTvDetails: jest.Mock;
    let searchPerson: jest.Mock;
    let enabled: boolean;
    let resolveBySearch: jest.Mock;
    let isKnownBadProviderId: jest.Mock;
    let rememberBadProviderId: jest.Mock;

    // The services Jest target has no @angular/core/testing — build the
    // service in a plain injection context instead of TestBed.
    function createService(
        matches: TmdbMatchService | null = null,
        seasonFactory: () => object = () => ({}),
        readCache: jest.Mock = jest.fn().mockResolvedValue(null),
        person: object = {},
        saga: object = {}
    ): TmdbEnrichmentService {
        const injector = Injector.create({
            providers: [
                { provide: TmdbMatchService, useValue: matches },
                {
                    provide: TmdbRuntimeService,
                    useValue: {
                        isEnabled: () => enabled,
                        apiKey: () => 'key',
                        language: () => 'en-US',
                        appLanguage: () => 'en',
                    },
                },
                {
                    provide: TmdbApiService,
                    useValue: {
                        getMovieDetails,
                        getTvDetails,
                        // The people's entry asks TMDB a path (idea 116).
                        request: async (
                            _path: string,
                            asked: { query: string; language: string },
                            key: string
                        ) => ({
                            results: await searchPerson(
                                asked.query,
                                asked.language,
                                key
                            ),
                        }),
                    },
                },
                {
                    provide: TmdbCacheService,
                    useValue: {
                        get: readCache,
                        set: jest.fn().mockResolvedValue(undefined),
                        isFresh: () => false,
                    },
                },
                {
                    provide: TmdbIdResolverService,
                    useValue: {
                        resolveBySearch,
                        isKnownBadProviderId,
                        rememberBadProviderId,
                    },
                },
                { provide: TmdbPersonService, useValue: person },
                {
                    provide: TmdbPeopleService,
                    useFactory: () => new TmdbPeopleService(),
                },
                { provide: TmdbCollectionService, useValue: saga },
                { provide: TmdbSeasonService, useFactory: seasonFactory },
                { provide: TmdbTrendingService, useValue: {} },
            ],
        });
        return runInInjectionContext(
            injector,
            () => new TmdbEnrichmentService()
        );
    }

    beforeEach(() => {
        getMovieDetails = jest.fn().mockResolvedValue(matrix);
        getTvDetails = jest.fn();
        searchPerson = jest.fn();
        enabled = true;
        resolveBySearch = jest.fn().mockResolvedValue(null);
        isKnownBadProviderId = jest.fn().mockResolvedValue(false);
        rememberBadProviderId = jest.fn().mockResolvedValue(undefined);
    });

    it('loads one season client only when season metadata is requested', async () => {
        const season = {
            getSeason: jest.fn().mockResolvedValue(null),
        };
        const factory = jest.fn(() => season);
        const service = createService(null, factory);
        expect(factory).not.toHaveBeenCalled();
        expect(await service.getSeason(100, 1)).toBeNull();
        expect(await service.getSeason(100, 2)).toBeNull();
        expect(factory).toHaveBeenCalledTimes(1);
        expect(season.getSeason).toHaveBeenCalledWith(100, 1);
        expect(season.getSeason).toHaveBeenCalledWith(100, 2);
    });

    // Idea 116: « tu tapes « Jason Statham » : sa photo sort en haut ».
    it('asks a name typed once, again after a failure or twenty others, and never without TMDB', async () => {
        const statham = { id: 976, name: 'Jason Statham' };
        searchPerson
            .mockRejectedValueOnce(new Error('offline'))
            .mockResolvedValue([statham]);
        const service = createService();

        expect(await service.findPeople('Jason Statham')).toEqual([]);
        expect(await service.findPeople('Jason Statham')).toEqual([statham]);
        expect(await service.findPeople(' jason statham ')).toEqual([statham]);
        const asked = ['Jason Statham', 'en-US', 'key'];
        expect(searchPerson.mock.calls).toEqual([asked, asked]);

        for (let other = 0; other < 20; other++) {
            await service.findPeople(`somebody ${other}`);
        }
        await service.findPeople('Jason Statham');
        expect(searchPerson).toHaveBeenCalledTimes(23);

        enabled = false;
        expect(await service.findPeople('Jason Statham')).toEqual([]);
        expect(await service.findPeople('Omar Sy')).toEqual([]);
        expect(searchPerson).toHaveBeenCalledTimes(23);
    });

    it('uses a valid provider id without searching at all', async () => {
        const service = createService();

        const details = await service.enrichMovie({
            tmdbId: 900001,
            title: 'Synthetic Movie Alpha',
        });

        expect(details?.id).toBe(900001);
        expect(getMovieDetails).toHaveBeenCalledTimes(1);
        expect(resolveBySearch).not.toHaveBeenCalled();
        expect(rememberBadProviderId).not.toHaveBeenCalled();
    });

    it('honors an explicit user match even when its title and year contradict the provider', async () => {
        const matches = new TmdbMatchService();
        const matchIdentity: TmdbMatchIdentity = {
            provider: 'xtream',
            playlistId: 'manual-movie',
            mediaType: 'movie',
            itemId: '42',
        };
        await matches.save(matchIdentity, {
            mode: 'manual',
            tmdbId: 999,
            title: 'Other film',
        });
        getMovieDetails.mockResolvedValue(unrelated);
        const service = createService(matches);
        expect(
            (
                await service.enrichMovie({
                    title: 'Synthetic Movie Alpha',
                    year: 1999,
                    tmdbId: 900001,
                    matchIdentity,
                })
            )?.id
        ).toBe(999);
        expect(getMovieDetails).toHaveBeenCalledWith(999, 'en-US', 'key');
        expect(resolveBySearch).not.toHaveBeenCalled();
        await matches.save(matchIdentity, { mode: 'provider' });
        getMovieDetails.mockClear();
        expect(
            await service.enrichMovie({
                title: 'Synthetic Movie Alpha',
                tmdbId: 900001,
                matchIdentity,
            })
        ).toBeNull();
        expect(getMovieDetails).not.toHaveBeenCalled();
        await matches.save(matchIdentity, null);
        getMovieDetails.mockResolvedValue(matrix);
        expect(
            (
                await service.enrichMovie({
                    title: 'Synthetic Movie Alpha',
                    tmdbId: 900001,
                    matchIdentity,
                })
            )?.id
        ).toBe(900001);
    });

    // 5-FICHES-F4: what needs only the show's number is asked beside its page.
    it('tells the show matched, by the search or by hand, before asking its page; a provider’s own number never', async () => {
        const told: string[] = [];
        const onShowMatched = (tmdbId: number) => {
            told.push(`show ${tmdbId}`);
        };
        getTvDetails.mockImplementation(async (tmdbId: number) => {
            told.push(`page ${tmdbId}`);
            return { id: tmdbId, name: 'Synthetic Series Alpha' };
        });
        resolveBySearch.mockResolvedValue(70523);
        const matches = new TmdbMatchService();
        const matchIdentity: TmdbMatchIdentity = {
            provider: 'xtream',
            playlistId: 'manual-series',
            mediaType: 'tv',
            itemId: '7',
        };
        const service = createService(matches);
        const title = 'Synthetic Series Alpha';
        await service.enrichTv({ title, onShowMatched });
        expect(told.slice(0, 2)).toEqual(['show 70523', 'page 70523']);

        told.length = 0;
        await matches.save(matchIdentity, {
            mode: 'manual',
            tmdbId: 999,
            title: 'Other show',
        });
        await service.enrichTv({ title, matchIdentity, onShowMatched });
        expect(told.slice(0, 2)).toEqual(['show 999', 'page 999']);

        told.length = 0;
        await service.enrichTv({ title, tmdbId: 1399, onShowMatched });
        expect(told).toContain('page 1399');
        expect(told).not.toContain('show 1399');
    });

    it('asks the page of the number its card has beside the search, once, and shows the one the search finds', async () => {
        const name = 'FR - Synthetic Series Alpha';
        const readCache = jest.fn(async (_media: string, key: string) =>
            key === `cardTitle:${name}` ? { tmdbId: 70523 } : null
        );
        const turns = async (count: number, until = () => false) => {
            for (let turn = 0; turn < count && !until(); turn += 1)
                await new Promise((resolve) => setTimeout(resolve));
        };
        /** One sheet opened: what is asked before the search answers, then in all. */
        const open = async (
            searched: number,
            title: string | null,
            mediaType: 'movie' | 'tv' = 'tv'
        ) => {
            let found: (tmdbId: number) => void = () => undefined;
            let answer: () => void = () => undefined;
            const answered = new Promise<void>((resolve) => {
                answer = resolve;
            });
            const asked: number[] = [];
            const told: number[] = [];
            const page = async (tmdbId: number) => {
                asked.push(tmdbId);
                await answered;
                return { id: tmdbId, name: 'Alpha', title: 'Alpha' };
            };
            getTvDetails.mockImplementation(page);
            getMovieDetails.mockImplementation(page);
            resolveBySearch.mockReset().mockImplementation(
                () =>
                    new Promise<number>((resolve) => {
                        found = resolve;
                    })
            );
            const service = createService(
                new TmdbMatchService(),
                undefined,
                readCache
            );
            const query = {
                title: 'Synthetic Series Alpha',
                matchIdentity: {
                    provider: 'xtream' as const,
                    playlistId: 'card-match',
                    mediaType,
                    itemId: '7',
                    title,
                },
                onShowMatched: (tmdbId: number) => {
                    told.push(tmdbId);
                },
            };
            const sheet =
                mediaType === 'tv'
                    ? service.enrichTv(query)
                    : service.enrichMovie(query);
            await turns(200, () => resolveBySearch.mock.calls.length > 0);
            await turns(5);
            const ahead = [...asked];
            found(searched);
            await turns(5);
            answer();
            return { ahead, asked, told, shown: (await sheet)?.id };
        };

        expect(await open(70523, name)).toEqual({
            ahead: [70523],
            asked: [70523],
            told: [70523, 70523],
            shown: 70523,
        });
        expect(await open(1399, name)).toEqual({
            ahead: [70523],
            asked: [70523, 1399],
            told: [70523, 1399],
            shown: 1399,
        });
        for (const unknown of ['FR - Another Series', null])
            expect(await open(1399, unknown)).toEqual({
                ahead: [],
                asked: [1399],
                told: [1399],
                shown: 1399,
            });
        expect(await open(70523, name, 'movie')).toEqual({
            ahead: [70523],
            asked: [70523],
            told: [],
            shown: 70523,
        });
    });

    // 5-FICHE-SERIE-TMDB-CHERCHE-APRES-LE-FOURNISSEUR-F6: a show never
    // opened waited for the search, then for its page.
    it('shows the page of the number its provider gives a show without waiting for the search, only under the very name and year', async () => {
        const turns = async (count: number, until = () => false) => {
            for (let turn = 0; turn < count && !until(); turn += 1)
                await new Promise((resolve) => setTimeout(resolve));
        };
        const alpha = {
            id: 70523,
            name: 'Synthetic Series Alpha',
            first_air_date: '2017-12-01',
        };
        /** One sheet: what is shown and asked before the search answers, then after. */
        const open = async (
            page: object | Error,
            query: object = {},
            searched: number | null | Error = 1399
        ) => {
            const asked: number[] = [];
            const told: number[] = [];
            let answer: () => void = () => undefined;
            const answered = new Promise<void>((resolve) => {
                answer = resolve;
            });
            getTvDetails.mockImplementation(async (tmdbId: number) => {
                asked.push(tmdbId);
                if (tmdbId === 1399) return { id: 1399, name: 'Searched' };
                if (page instanceof Error) throw page;
                return page;
            });
            resolveBySearch.mockReset().mockImplementation(async () => {
                await answered;
                if (searched instanceof Error) throw searched;
                return searched;
            });
            let shown: number | null | undefined;
            const sheet = createService()
                .enrichTv({
                    title: 'FR - Synthetic Series Alpha',
                    year: 2017,
                    providerShowId: '70523',
                    onShowMatched: (tmdbId: number) => {
                        told.push(tmdbId);
                    },
                    ...query,
                })
                .then((details) => {
                    shown = details?.id ?? null;
                });
            await turns(200, () => resolveBySearch.mock.calls.length > 0);
            await turns(5);
            const before = shown;
            answer();
            await sheet;
            await turns(5);
            return { before, shown, asked, told };
        };

        const sure = {
            before: 70523,
            shown: 70523,
            asked: [70523],
            told: [70523],
        };
        expect(await open(alpha)).toEqual(sure);
        // The search down, or finding nothing: its page is still the show's.
        expect(await open(alpha, {}, new Error('offline'))).toEqual(sure);
        expect(await open(alpha, {}, null)).toEqual(sure);
        // The year its name carries is one too.
        const tagged = { title: 'Synthetic Series Alpha (2017)', year: null };
        expect(await open(alpha, tagged)).toEqual(sure);

        const doubt = {
            before: undefined,
            shown: 1399,
            asked: [70523, 1399],
            told: [70523, 1399],
        };
        // A remake bears the same name, another show the same year.
        for (const date of ['2016-12-01', '1978-09-17', '', undefined]) {
            const page = { ...alpha, first_air_date: date };
            expect(await open(page)).toEqual(doubt);
        }
        expect(await open({ ...alpha, name: 'Beta' })).toEqual(doubt);
        expect(await open(alpha, { year: null })).toEqual(doubt);
        expect(await open(new Error('offline'))).toEqual(doubt);
        expect(rememberBadProviderId).not.toHaveBeenCalled();

        // A dead number is remembered, and one known dead not asked.
        const dead = new TmdbApiError(404, 'Not Found');
        expect(await open(dead)).toEqual(doubt);
        expect(rememberBadProviderId.mock.calls).toEqual([['tv', 70523]]);
        const unasked = { ...doubt, asked: [1399], told: [1399] };
        isKnownBadProviderId.mockResolvedValue(true);
        expect(await open(alpha)).toEqual(unasked);
        isKnownBadProviderId.mockResolvedValue(false);
        for (const providerShowId of ['', '0', 'N/A', null, undefined])
            expect(await open(alpha, { providerShowId })).toEqual(unasked);
    });

    it('asks a season ahead through the one season client', async () => {
        const season = { askAhead: jest.fn() };
        createService(null, () => season).askSeasonAhead(100, 1);
        await new Promise((resolve) => setTimeout(resolve));
        expect(season.askAhead).toHaveBeenCalledWith(100, 1);
    });

    // 5-FICHES-ACTEUR-AVANT-LE-CLIC-F4: the click takes what the rest asked,
    // so both must reach the one client that keeps it.
    it('asks a person ahead through the service their page reads', async () => {
        const person = {
            askAhead: jest.fn(),
            getPersonDetails: jest.fn().mockResolvedValue({ id: 31 }),
        };
        const service = createService(null, undefined, undefined, person);
        service.askPersonAhead(31);
        expect(person.askAhead).toHaveBeenCalledWith(31);
        expect(await service.getPersonDetails(31)).toEqual({ id: 31 });
        expect(person.getPersonDetails).toHaveBeenCalledWith(31);
    });

    // 5-FICHES-SAGA-AVANT-LE-CLIC-F4: the row of the sheet reads the same one.
    it("asks a film's saga ahead through the service its sheet reads", () => {
        const saga = { askAhead: jest.fn() };
        createService(null, undefined, undefined, {}, saga).askSagaAhead({
            id: 10,
        });
        expect(saga.askAhead).toHaveBeenCalledWith({ id: 10 });
    });

    it('falls back to the title search when the provider id 404s', async () => {
        getMovieDetails
            .mockRejectedValueOnce(new TmdbApiError(404, 'Not Found'))
            .mockResolvedValueOnce(matrix);
        resolveBySearch.mockResolvedValue(900001);
        const service = createService();

        const details = await service.enrichMovie({
            tmdbId: 123456789,
            title: 'Synthetic Movie Alpha',
        });

        // Previously this returned null: the dead id skipped the search
        expect(details?.id).toBe(900001);
        expect(resolveBySearch).toHaveBeenCalledTimes(1);
        expect(rememberBadProviderId).toHaveBeenCalledWith('movie', 123456789);
    });

    it('prefers a confident search match over a stale provider id', async () => {
        // The id resolves, but to a 1979 film while our item is from 1999
        getMovieDetails
            .mockResolvedValueOnce(unrelated)
            .mockResolvedValueOnce(matrix);
        resolveBySearch.mockResolvedValue(900001);
        const service = createService();

        const details = await service.enrichMovie({
            tmdbId: 999,
            title: 'Synthetic Movie Alpha',
            year: 1999,
        });

        expect(details?.id).toBe(900001);
        // The id EXISTS — it is just wrong for this item. The bad-id row is
        // keyed by id alone and shared across playlists, so recording a
        // per-item mismatch would deny the direct lookup to every other
        // item that legitimately uses the same id.
        expect(rememberBadProviderId).not.toHaveBeenCalled();
    });

    it('does not blame the id for a transient failure', async () => {
        // Rate limit, bad key, 5xx or offline: the id may be perfectly
        // fine, so it must stay retryable rather than be disabled for days
        getMovieDetails.mockRejectedValue(new TmdbApiError(429, 'Too Many'));
        resolveBySearch.mockResolvedValue(null);
        const service = createService();

        await service.enrichMovie({
            tmdbId: 900001,
            title: 'Synthetic Movie Alpha',
        });

        expect(rememberBadProviderId).not.toHaveBeenCalled();
    });

    it('does not search after a transient provider-id failure', async () => {
        // The search would hit the same outage, and a title match that
        // does come back is weaker evidence than the id we already have
        getMovieDetails.mockRejectedValue(new TmdbApiError(503, 'Down'));
        resolveBySearch.mockResolvedValue(900001);
        const service = createService();
        const onUnanswered = jest.fn();

        const details = await service.enrichMovie({
            tmdbId: 900001,
            title: 'Synthetic Movie Alpha',
            onUnanswered,
        });

        expect(details).toBeNull();
        expect(resolveBySearch).not.toHaveBeenCalled();
        // This « nothing » is the outage's, not TMDB's word on the title.
        expect(onUnanswered).toHaveBeenCalledTimes(1);
    });

    it('does not blame the id for a network error', async () => {
        getMovieDetails.mockRejectedValue(new Error('offline'));
        resolveBySearch.mockResolvedValue(null);
        const service = createService();

        await service.enrichMovie({
            tmdbId: 900001,
            title: 'Synthetic Movie Alpha',
        });

        expect(rememberBadProviderId).not.toHaveBeenCalled();
    });

    it('keeps the provider payload when the title differs but the search finds nothing', async () => {
        // A localized provider title legitimately fails the name check —
        // TMDB returns titles in the REQUEST language. Never trade real
        // metadata for none on suspicion alone.
        getMovieDetails.mockResolvedValue(unrelated);
        resolveBySearch.mockResolvedValue(null);
        const service = createService();

        const details = await service.enrichMovie({
            tmdbId: 999,
            title: 'Синтетический фильм Бета',
            year: 1979,
        });

        expect(details?.id).toBe(999);
        expect(rememberBadProviderId).not.toHaveBeenCalled();
    });

    it('never lets a name mismatch alone unseat a working provider id', async () => {
        // "IT - Chapter Two" normalizes to "chapter two" (the ALL-CAPS "IT"
        // reads as a language tag), so the correct payload fails the name
        // check. With no year to arbitrate, a search for "chapter two"
        // would confidently return the 1979 film of that name.
        getMovieDetails.mockResolvedValue({
            id: 474350,
            title: 'It Chapter Two',
            original_title: 'It Chapter Two',
            overview: 'Plot',
        });
        resolveBySearch.mockResolvedValue(30619);
        const service = createService();

        const details = await service.enrichMovie({
            tmdbId: 474350,
            title: 'IT - Chapter Two',
        });

        expect(details?.id).toBe(474350);
        expect(resolveBySearch).not.toHaveBeenCalled();
    });

    it('catches a stale id that shares the title but not the year', async () => {
        // The scraper case: "Blade Runner 2049" carrying the 1982 film's id.
        // Both titles normalize to "blade runner", so only the year sees it.
        getMovieDetails
            .mockResolvedValueOnce({
                id: 78,
                title: 'Blade Runner',
                release_date: '1982-06-25',
            })
            .mockResolvedValueOnce({
                id: 335984,
                title: 'Blade Runner 2049',
                release_date: '2017-10-04',
            });
        resolveBySearch.mockResolvedValue(335984);
        const service = createService();

        const details = await service.enrichMovie({
            tmdbId: 78,
            title: 'Blade Runner 2049',
            year: 2017,
        });

        expect(details?.id).toBe(335984);
    });

    it('keeps the provider payload when the competing search throws', async () => {
        // Same reasoning as above, but the search never returns a verdict:
        // TMDB is offline or rate-limiting. Details in hand beat nothing.
        getMovieDetails.mockResolvedValue(unrelated);
        resolveBySearch.mockRejectedValue(new TmdbApiError(503, 'Down'));
        const service = createService();

        const details = await service.enrichMovie({
            tmdbId: 999,
            title: 'Синтетический фильм Бета',
            year: 1999,
        });

        expect(details?.id).toBe(999);
    });

    it('skips a provider id already known to be bad', async () => {
        isKnownBadProviderId.mockResolvedValue(true);
        resolveBySearch.mockResolvedValue(900001);
        const service = createService();

        const details = await service.enrichMovie({
            tmdbId: 123456789,
            title: 'Synthetic Movie Alpha',
        });

        expect(details?.id).toBe(900001);
        // One details call for the searched id — none for the dead one
        expect(getMovieDetails).toHaveBeenCalledTimes(1);
        expect(getMovieDetails).toHaveBeenCalledWith(900001, 'en-US', 'key');
    });

    it('returns null when there is no provider id and no search match', async () => {
        const service = createService();
        const onUnanswered = jest.fn();

        await expect(
            service.enrichMovie({ title: 'Unknown Thing', onUnanswered })
        ).resolves.toBeNull();
        expect(getMovieDetails).not.toHaveBeenCalled();
        expect(onUnanswered).not.toHaveBeenCalled();

        // The same « nothing » when the search itself could not be made.
        resolveBySearch.mockRejectedValueOnce(new Error('offline'));
        await expect(
            service.enrichMovie({ title: 'Unknown Thing', onUnanswered })
        ).resolves.toBeNull();
        expect(onUnanswered).toHaveBeenCalledTimes(1);
    });

    // 3R-RECHERCHE-NOM-FR-FICHE-F5 (C419 A; Hugo, 8 Dec 2026 at 22:05: « pk
    // c'est ecrit venimeuses sur la fiche mais le nom du titre est crawlers »):
    // the page a sheet reads reaches the cards' pass with its list name.
    describe('the sheet’s name told to the cards (C419 A)', () => {
        let heard: TmdbSheetNameHeard[];
        let leave: () => void;
        const identity = (title?: string | null): TmdbMatchIdentity => ({
            provider: 'xtream',
            playlistId: 'synthetic-x',
            mediaType: 'movie',
            itemId: '7',
            title,
        });

        beforeEach(() => {
            heard = [];
            leave = onTmdbSheetName((next) => heard.push(next));
        });

        afterEach(() => leave());

        it('tells the page read, its number and the language it was read in', async () => {
            const service = createService(new TmdbMatchService());
            await service.enrichMovie({
                tmdbId: 900001,
                title: 'Synthetic Movie Alpha',
                matchIdentity: identity('FR - Synthetic Movie Alpha (2026)'),
            });
            expect(heard).toEqual([
                {
                    mediaType: 'movie',
                    title: 'FR - Synthetic Movie Alpha (2026)',
                    tmdbId: 900001,
                    name: 'Synthetic Movie Alpha',
                    original: 'Synthetic Movie Alpha',
                    language: 'en-US',
                },
            ]);
        });

        it('tells a series’ page too', async () => {
            const service = createService(new TmdbMatchService());
            getTvDetails.mockResolvedValue({
                id: 91,
                name: 'Le Spectacle',
                original_name: 'The Show',
            });
            await service.enrichTv({
                tmdbId: 91,
                title: 'The Show',
                matchIdentity: {
                    ...identity('FR - Synthetic Show (2025)'),
                    mediaType: 'tv',
                },
            });
            expect(heard).toEqual([
                expect.objectContaining({
                    mediaType: 'tv',
                    title: 'FR - Synthetic Show (2025)',
                    tmdbId: 91,
                    name: 'Le Spectacle',
                }),
            ]);
        });

        it('tells nothing without the list name, nor for no page', async () => {
            const service = createService(new TmdbMatchService());
            await service.enrichMovie({
                tmdbId: 900001,
                title: 'Synthetic Movie Alpha',
            });
            await service.enrichMovie({
                tmdbId: 900001,
                title: 'Synthetic Movie Alpha',
                matchIdentity: identity(null),
            });
            await service.enrichMovie({ title: 'Unknown Thing' });
            expect(heard).toEqual([]);
        });
    });
});
