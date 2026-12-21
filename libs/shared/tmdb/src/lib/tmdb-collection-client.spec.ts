import { TmdbApiClient } from './tmdb-api-client';
import {
    TMDB_COLLECTION_CACHE_TTL_MS,
    TmdbCollectionClient,
} from './tmdb-collection-client';
import { TmdbMemoryCache } from './tmdb-memory-cache';

// Idea 20 (CHOISIES.md:94): the saga under a film's sheet comes from one
// light `/collection/{id}`, kept seven days as the old Aurora kept it
// (`TMDB_TTL`, src/main/tmdb/client.ts:13); a failure is never kept.
const runtime = {
    isEnabled: () => true,
    apiKey: () => 'fixture',
    language: () => 'fr-FR',
    appLanguage: () => 'fr',
};
const saga = {
    id: 10,
    name: 'Star Wars - Saga',
    parts: [
        { id: 2, title: "L'Empire contre-attaque", release_date: '1980-05-20' },
        { id: 1, title: 'La Guerre des étoiles', release_date: '1977-05-25' },
    ],
};
const expected = {
    id: 10,
    name: 'Star Wars - Saga',
    parts: [
        {
            tmdbId: 1,
            title: 'La Guerre des étoiles',
            year: 1977,
            posterUrl: null,
        },
        {
            tmdbId: 2,
            title: "L'Empire contre-attaque",
            year: 1980,
            posterUrl: null,
        },
    ],
};

afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
});

it('asks /collection/{id} in the language, once, and keeps it seven days', async () => {
    jest.useFakeTimers({ now: new Date('2026-11-22T18:00:00Z') });
    const fetch = jest
        .spyOn(globalThis, 'fetch')
        .mockImplementation(async (input) => {
            const url = new URL(String(input));
            expect(url.pathname.endsWith('/collection/10')).toBe(true);
            expect(url.searchParams.get('language')).toBe('fr-FR');
            return Response.json(saga);
        });
    const client = new TmdbCollectionClient(
        runtime,
        new TmdbApiClient(),
        new TmdbMemoryCache()
    );

    expect(await client.getCollection({ id: 10 })).toEqual(expected);
    expect(await client.getCollection({ id: 10 })).toEqual(expected);
    expect(fetch).toHaveBeenCalledTimes(1);

    jest.setSystemTime(
        new Date('2026-11-22T18:00:00Z').getTime() +
            TMDB_COLLECTION_CACHE_TTL_MS +
            1
    );
    await client.getCollection({ id: 10 });
    expect(fetch).toHaveBeenCalledTimes(2);
});

it('asks nothing when TMDB is off, or the film is in no saga', async () => {
    const fetch = jest.spyOn(globalThis, 'fetch');
    const cache = new TmdbMemoryCache();
    expect(
        await new TmdbCollectionClient(
            { ...runtime, isEnabled: () => false },
            new TmdbApiClient(),
            cache
        ).getCollection({ id: 10 })
    ).toBeNull();
    const client = new TmdbCollectionClient(
        runtime,
        new TmdbApiClient(),
        cache
    );
    expect(await client.getCollection(null)).toBeNull();
    expect(await client.getCollection(undefined)).toBeNull();
    expect(await client.getCollection({ id: 0 })).toBeNull();
    expect(await client.getCollection({ id: 1.5 })).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
});

it('keeps a stale saga when TMDB cannot be reached, and keeps no failure', async () => {
    jest.useFakeTimers({ now: new Date('2026-11-22T18:00:00Z') });
    const fetch = jest
        .spyOn(globalThis, 'fetch')
        .mockImplementationOnce(async () => Response.json(saga))
        .mockImplementation(async () => {
            throw new TypeError('offline');
        });
    const report = jest.fn();
    const client = new TmdbCollectionClient(
        runtime,
        new TmdbApiClient(),
        new TmdbMemoryCache(),
        report
    );
    await client.getCollection({ id: 10 });
    jest.setSystemTime(
        new Date('2026-11-22T18:00:00Z').getTime() +
            TMDB_COLLECTION_CACHE_TTL_MS +
            1
    );

    expect(await client.getCollection({ id: 10 })).toEqual(expected);
    expect(report).toHaveBeenCalledWith('TMDB collection lookup failed.');

    // Nothing kept for that saga: nothing shown, and asked again next time.
    expect(await client.getCollection({ id: 42 })).toBeNull();
    expect(await client.getCollection({ id: 42 })).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(4);
});

it('names the saga from the film when its answer has no name', async () => {
    jest.spyOn(globalThis, 'fetch').mockImplementation(async () =>
        Response.json({ id: 11, parts: [] })
    );
    const client = new TmdbCollectionClient(
        runtime,
        new TmdbApiClient(),
        new TmdbMemoryCache()
    );

    expect(
        await client.getCollection({ id: 11, name: 'Alien - Saga' })
    ).toEqual({ id: 11, name: 'Alien - Saga', parts: [] });
});
