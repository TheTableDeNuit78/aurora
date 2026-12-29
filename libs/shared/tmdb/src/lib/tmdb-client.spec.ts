import type { TmdbCacheEntry } from '@iptvnator/shared/interfaces';
import { TmdbAiringClient } from './tmdb-airing-client';
import { TmdbApiClient } from './tmdb-api-client';
import { TmdbCollectionClient } from './tmdb-collection-client';
import { TmdbIdResolver } from './tmdb-id-resolver';
import { TmdbMemoryCache } from './tmdb-memory-cache';
import { TmdbMetadataClient } from './tmdb-metadata-client';
import { TmdbPersonClient } from './tmdb-person-client';
import { TmdbSeasonClient } from './tmdb-season-client';

const movie = {
    id: 603,
    title: 'The Matrix',
    release_dates: { results: [] },
    release_date: '1999-03-30',
    overview: 'Overview',
    original_language: 'en',
};
const runtime = {
    isEnabled: () => true,
    apiKey: () => 'test-key',
    language: () => 'en-US',
    appLanguage: () => 'en',
};
function client(signal?: AbortSignal) {
    const api = new TmdbApiClient(signal);
    const cache = new TmdbMemoryCache();
    return new TmdbMetadataClient(
        runtime,
        api,
        cache,
        new TmdbIdResolver(runtime, api, cache)
    );
}
function frenchClient() {
    const french = { ...runtime, language: () => 'fr-FR' };
    const api = new TmdbApiClient();
    const cache = new TmdbMemoryCache();
    return new TmdbMetadataClient(
        french,
        api,
        cache,
        new TmdbIdResolver(french, api, cache)
    );
}
afterEach(() => jest.restoreAllMocks());

it('retries an English provider title in English when localized and original names cannot corroborate it', async () => {
    const requests: string[] = [];
    jest.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
        const url = new URL(String(input));
        requests.push(`${url.pathname}:${url.searchParams.get('language')}`);
        if (url.pathname.includes('/search/'))
            return Response.json({
                results: [
                    {
                        id: 127865,
                        name:
                            url.searchParams.get('language') === 'en-US'
                                ? 'The Chestnut Man'
                                : 'Каштановый человечек',
                        original_name: 'Kastanjemanden',
                        first_air_date: '2021-09-29',
                    },
                ],
            });
        return Response.json({
            id: 127865,
            name: 'Каштановый человечек',
            overview: 'Russian plot',
            original_language: 'ru',
            content_ratings: { results: [] },
        });
    });
    const api = new TmdbApiClient();
    const cache = new TmdbMemoryCache();
    const russian = {
        ...runtime,
        appLanguage: () => 'ru',
        language: () => 'ru-RU',
    };
    const metadata = new TmdbMetadataClient(
        russian,
        api,
        cache,
        new TmdbIdResolver(russian, api, cache)
    );
    expect(
        (await metadata.enrichTv({ title: 'The Chestnut Man s02', year: 2026 }))
            ?.id
    ).toBe(127865);
    expect(requests).toEqual([
        '/3/search/tv:ru-RU',
        '/3/search/tv:en-US',
        '/3/tv/127865:ru-RU',
    ]);
    await metadata.enrichTv({ title: 'The Chestnut Man s02', year: 2026 });
    expect(requests).toHaveLength(3);
});

it('recovers dead provider IDs, caches confident searches and reuses detail metadata', async () => {
    const requests: string[] = [];
    jest.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
        const url = new URL(String(input));
        requests.push(url.pathname);
        if (url.pathname === '/3/movie/999')
            return new Response('', { status: 404 });
        return Response.json(
            url.pathname.includes('/search/') ? { results: [movie] } : movie
        );
    });
    const metadata = client();
    const query = { tmdbId: 999, title: 'The Matrix (1999)', year: 1999 };
    // No `images` in the mocked details: checked, with no textless backdrop.
    const enriched = {
        ...movie,
        textless_backdrop_path: null,
        textless_backdrop_path_2: null,
    };
    expect(await metadata.enrichMovie(query)).toEqual(enriched);
    expect(await metadata.enrichMovie(query)).toEqual(enriched);
    expect(requests).toEqual([
        '/3/movie/999',
        '/3/search/movie',
        '/3/movie/603',
    ]);
});
// 5-TMDB-UNE-SEULE-DEMANDE-F6: the sheet waited for a second page. Now only
// for a trailer in a language the first could not bring (Croatian), never for
// one it asked and TMDB has none of (Korean, 5-TMDB-ENCORE-DEUX-DEMANDES-F1).
it.each([
    ['movie', 'en', ['en'], ['fr-FR']],
    ['tv', 'en', ['en'], ['fr-FR']],
    ['movie', 'ko', [], ['fr-FR']],
    ['tv', 'ko', [], ['fr-FR']],
    ['movie', 'hr', ['its own page'], ['fr-FR', 'hr']],
    ['tv', 'hr', ['its own page'], ['fr-FR', 'hr']],
] as const)(
    'shows a %s made in "%s" without a French trailer: %j, asked in %j',
    async (kind, original_language, trailers, languages) => {
        const requests: URL[] = [];
        jest.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
            const url = new URL(String(input));
            requests.push(url);
            const listed = url.searchParams.has('include_video_language');
            return Response.json({
                ...movie,
                original_language,
                name: movie.title,
                first_air_date: movie.release_date,
                content_ratings: { results: [] },
                videos: {
                    results: (listed ? ['de', 'en'] : ['its own page']).map(
                        (key) => ({
                            site: 'YouTube',
                            type: 'Trailer',
                            key,
                            iso_639_1: listed ? key : 'en',
                        })
                    ),
                },
            });
        });
        const metadata = frenchClient();
        const query = { tmdbId: 603, title: 'The Matrix', year: 1999 };
        const open = () =>
            kind === 'movie'
                ? metadata.enrichMovie(query)
                : metadata.enrichTv(query);
        for (const details of [await open(), await open()]) {
            expect(details?.videos?.results?.map(({ key }) => key)).toEqual(
                trailers
            );
        }
        expect(
            requests.map(({ pathname, searchParams }) => [
                pathname,
                searchParams.get('language'),
            ])
        ).toEqual(languages.map((language) => [`/3/${kind}/603`, language]));
        expect(requests[0].searchParams.get('include_video_language')).toMatch(
            /^fr,en,/
        );
    }
);
// 5-TMDB-ENCORE-DEUX-DEMANDES-F1: the overview of its own language came with a
// second page. Now with the first, where it is sure to be the same text: the
// one of the region TMDB answers for (a Spanish series told in Mexico alone has
// none on its own page, the provider's shows).
it.each([
    ['movie', 'en', '', ['en-GB', 'es-US', 'en-US'], 'en-US', ['fr-FR']],
    ['movie', 'es', '', ['es-MX', 'es-ES'], 'es-ES', ['fr-FR']],
    ['tv', 'ko', '', ['en-US', 'ko-KR'], 'ko-KR', ['fr-FR']],
    ['tv', 'ja', '', ['ja-JP'], 'ja-JP', ['fr-FR']],
    ['tv', 'en', 'Résumé', ['en-US'], 'Résumé', ['fr-FR']],
    ['movie', 'fr', '', ['fr-CA', 'en-US'], '', ['fr-FR']],
    ['tv', 'es', '', ['es-MX'], 'its own', ['fr-FR', 'es alone']],
    ['tv', 'hr', '', ['hr-HR'], 'its own', ['fr-FR', 'hr alone']],
    ['tv', 'en', '', ['en-GB'], 'its own', ['fr-FR', 'en alone']],
    ['tv', 'ko', '', ['en-US'], 'its own', ['fr-FR', 'ko alone']],
] as const)(
    'tells a %s made in "%s" (French: "%s", told in %j): "%s", asked in %j',
    async (kind, original_language, french, told, overview, languages) => {
        const asked: string[] = [];
        jest.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
            const { searchParams } = new URL(String(input));
            const language = searchParams.get('language');
            const translated = searchParams
                .get('append_to_response')
                ?.endsWith(',translations');
            asked.push(`${language}${translated ? '' : ' alone'}`);
            return Response.json({
                ...movie,
                original_language,
                name: movie.title,
                first_air_date: movie.release_date,
                content_ratings: { results: [] },
                overview: language === 'fr-FR' ? french : 'its own',
                videos: {
                    results: [
                        {
                            site: 'YouTube',
                            type: 'Trailer',
                            key: 'fr',
                            iso_639_1: 'fr',
                        },
                    ],
                },
                ...(translated
                    ? {
                          translations: {
                              translations: told.map((region) => ({
                                  iso_639_1: region.slice(0, 2),
                                  iso_3166_1: region.slice(3),
                                  data: { overview: region },
                              })),
                          },
                      }
                    : {}),
            });
        });
        const metadata = frenchClient();
        const query = { tmdbId: 603, title: 'The Matrix', year: 1999 };
        const open = () =>
            kind === 'movie'
                ? metadata.enrichMovie(query)
                : metadata.enrichTv(query);
        for (const details of [await open(), await open()]) {
            expect(details?.overview).toBe(overview);
            // Whichever way it came, and read again from the cache.
            expect(details?.aurora_original_overview).toBe(
                french || !overview ? undefined : true
            );
            expect(details).not.toHaveProperty('translations');
        }
        expect(asked).toEqual(languages);
    }
);
it('does not replace a provider ID after an authentication or rate-limit failure', async () => {
    const fetch = jest
        .spyOn(globalThis, 'fetch')
        .mockResolvedValue(new Response('', { status: 429 }));
    expect(
        await client().enrichMovie({
            tmdbId: 603,
            title: 'The Matrix',
            year: 1999,
        })
    ).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(1);
});
it('sends v3 keys and v4 read tokens through their documented authentication channels', async () => {
    const fetch = jest
        .spyOn(globalThis, 'fetch')
        .mockImplementation(async () => Response.json({}));
    const api = new TmdbApiClient();
    expect(await api.validateApiKey('v3-key')).toBe(true);
    const first = fetch.mock.calls[0];
    expect(new URL(String(first[0])).searchParams.get('api_key')).toBe(
        'v3-key'
    );
    expect(first[1]?.headers).not.toHaveProperty('authorization');
    expect(await api.validateApiKey('eyJ.fake-read-token')).toBe(true);
    const second = fetch.mock.calls[1];
    expect(new URL(String(second[0])).searchParams.has('api_key')).toBe(false);
    expect(second[1]?.headers).toHaveProperty(
        'authorization',
        'Bearer eyJ.fake-read-token'
    );
});
it('passes caller cancellation to fetch and does not launch follow-up searches after abort', async () => {
    const abort = new AbortController();
    const fetch = jest.spyOn(globalThis, 'fetch').mockImplementation(
        (_input, init) =>
            new Promise((_resolve, reject) => {
                expect(init?.signal).toBe(abort.signal);
                init?.signal?.addEventListener('abort', () =>
                    reject(new Error('aborted'))
                );
                abort.abort();
            })
    );
    expect(
        await client(abort.signal).enrichMovie({
            tmdbId: 603,
            title: 'The Matrix',
        })
    ).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(1);
});
// 5-FICHES-TMDB-SANS-ATTENDRE-LA-BASE-F4 (Hugo, 20 Dec 2026 at 14:08: « tres
// bien reduire tout le temps en ms de chaque truc de l'app »): a base busy with
// an import writes late, and no answer waits for its row.
it('shows every answer of TMDB while the base is still writing its row', async () => {
    const answers: Record<string, unknown> = {
        '/3/search/movie': { results: [movie] },
        '/3/movie/603': movie,
        '/3/tv/7/season/1': {
            episodes: [{ episode_number: 1, name: 'Pilot', overview: 'Plot' }],
        },
        '/3/tv/7': {
            next_episode_to_air: { season_number: 3, episode_number: 7 },
            origin_country: ['US'],
        },
        '/3/person/10': { id: 10, name: 'New' },
        '/3/person/11': { id: 11, biography: 'English life' },
        '/3/collection/10': { id: 10, name: 'Saga', parts: [] },
    };
    jest.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
        const answer = answers[new URL(String(input)).pathname];
        return answer
            ? Response.json(answer)
            : new Response('', { status: 404 });
    });
    const french = { ...runtime, language: () => 'fr-FR' };
    const api = new TmdbApiClient();
    const cache = new TmdbMemoryCache();
    await cache.set({
        mediaType: 'person',
        lookupKey: 'person:11',
        language: 'fr-FR',
        tmdbId: 11,
        payload: JSON.stringify({ id: 11, name: 'Kept', biography: '' }),
    });
    const written: string[] = [];
    jest.spyOn(cache, 'set').mockImplementation((entry: TmdbCacheEntry) => {
        written.push(entry.lookupKey);
        return new Promise<void>(() => undefined);
    });

    // A dead provider number, then the title search, then the film's page.
    const found = await new TmdbMetadataClient(
        runtime,
        api,
        cache,
        new TmdbIdResolver(runtime, api, cache)
    ).enrichMovie({ tmdbId: 404404, title: 'The Matrix', year: 1999 });
    expect(found?.id).toBe(603);
    expect(written).toHaveLength(3);
    const seasons = new TmdbSeasonClient(runtime, api, cache);
    const season = await seasons.getSeason(7, 1);
    expect(season?.episodes?.[0].name).toBe('Pilot');
    const people = new TmdbPersonClient(french, api, cache);
    expect((await people.getPersonDetails(10))?.name).toBe('New');
    const filled = await people.getPersonDetails(11);
    expect(filled?.biography).toBe('English life');
    const sagas = new TmdbCollectionClient(runtime, api, cache);
    expect((await sagas.getCollection({ id: 10 }))?.name).toBe('Saga');
    const dates = new TmdbAiringClient(runtime, api, cache);
    expect((await dates.getAiring(7))?.country).toBe('US');
    expect(written).toHaveLength(8);
});
it('keeps a bounded LRU cache with language/type separation and expiry', async () => {
    const cache = new TmdbMemoryCache(2);
    const entry = {
        mediaType: 'movie' as const,
        lookupKey: 'id:1',
        language: 'en-US',
        tmdbId: 1,
        payload: '{}',
    };
    await cache.set(entry);
    await cache.set({ ...entry, language: 'de-DE' });
    expect(cache.isFresh(await cache.get('movie', 'id:1', 'en-US'), 1000)).toBe(
        true
    );
    await cache.set({ ...entry, mediaType: 'tv' });
    expect(await cache.get('movie', 'id:1', 'de-DE')).toBeNull();
    expect(await cache.get('tv', 'id:1', 'en-US')).not.toBeNull();
    expect(cache.isFresh({ ...entry, fetchedAt: '2000-01-01' }, 1000)).toBe(
        false
    );
});
