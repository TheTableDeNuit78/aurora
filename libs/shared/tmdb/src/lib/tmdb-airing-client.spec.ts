import { TmdbApiClient } from './tmdb-api-client';
import {
    TMDB_AIRING_CACHE_TTL_MS,
    TMDB_AIRING_RECENT,
    TmdbAiringClient,
} from './tmdb-airing-client';
import { TmdbMemoryCache } from './tmdb-memory-cache';

// Idea 9: the dates a series sheet shows come from one light `/tv/{id}`
// (no credits, images or videos), kept six hours — the full details stay
// cached thirty days, and an airing show would read a week late (the old
// Aurora's `agendaSerie`, `client.ts:345-383`).
const runtime = {
    isEnabled: () => true,
    apiKey: () => 'fixture',
    language: () => 'fr-FR',
    appLanguage: () => 'fr',
};
const show = {
    id: 1399,
    name: 'Show',
    next_episode_to_air: {
        season_number: 3,
        episode_number: 7,
        air_date: '2026-11-26',
    },
    origin_country: ['US'],
};

afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
});

it('asks /tv/{id} alone, once, and keeps the answer six hours', async () => {
    jest.useFakeTimers({ now: new Date('2026-11-22T18:00:00Z') });
    const fetch = jest
        .spyOn(globalThis, 'fetch')
        .mockImplementation(async (input) => {
            const url = new URL(String(input));
            expect(url.pathname.endsWith('/tv/1399')).toBe(true);
            expect(url.searchParams.get('append_to_response')).toBeNull();
            return Response.json(show);
        });
    const client = new TmdbAiringClient(
        runtime,
        new TmdbApiClient(),
        new TmdbMemoryCache()
    );

    const expected = {
        next: { season: 3, episode: 7, date: '2026-11-26' },
        country: 'US',
    };
    expect(await client.getAiring(1399)).toEqual(expected);
    expect(await client.getAiring(1399)).toEqual(expected);
    expect(fetch).toHaveBeenCalledTimes(1);

    jest.setSystemTime(
        new Date('2026-11-22T18:00:00Z').getTime() +
            TMDB_AIRING_CACHE_TTL_MS +
            1
    );
    await client.getAiring(1399);
    expect(fetch).toHaveBeenCalledTimes(2);
});

it('asks nothing when TMDB is off or the id is not one', async () => {
    const fetch = jest.spyOn(globalThis, 'fetch');
    const cache = new TmdbMemoryCache();
    expect(
        await new TmdbAiringClient(
            { ...runtime, isEnabled: () => false },
            new TmdbApiClient(),
            cache
        ).getAiring(1399)
    ).toBeNull();
    const client = new TmdbAiringClient(runtime, new TmdbApiClient(), cache);
    expect(await client.getAiring(0)).toBeNull();
    expect(await client.getAiring(Number.NaN)).toBeNull();
    expect(await client.getAiring(null)).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
});

it('keeps a stale answer when TMDB cannot be reached, and says so once', async () => {
    jest.useFakeTimers({ now: new Date('2026-11-22T18:00:00Z') });
    const fetch = jest
        .spyOn(globalThis, 'fetch')
        .mockImplementationOnce(async () => Response.json(show))
        .mockImplementation(async () => {
            throw new TypeError('offline');
        });
    const report = jest.fn();
    const client = new TmdbAiringClient(
        runtime,
        new TmdbApiClient(),
        new TmdbMemoryCache(),
        report
    );
    await client.getAiring(1399);
    jest.setSystemTime(
        new Date('2026-11-22T18:00:00Z').getTime() +
            TMDB_AIRING_CACHE_TTL_MS +
            1
    );

    expect(await client.getAiring(1399)).toEqual({
        next: { season: 3, episode: 7, date: '2026-11-26' },
        country: 'US',
    });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(report).toHaveBeenCalledWith('TMDB airing lookup failed.');

    // Nothing kept at all: nothing to show.
    expect(await client.getAiring(42)).toBeNull();
});

// C145 d2: the hovered card asks the line ahead; the opening that follows
// asks nothing, and one made while the hover still asks shares its request.
it('shares one request between two asks at once, then answers from memory, by language', async () => {
    const fetch = jest
        .spyOn(globalThis, 'fetch')
        .mockImplementation(async () => Response.json(show));
    const cache = new TmdbMemoryCache();
    const read = jest.spyOn(cache, 'get');
    let language = 'fr-FR';
    const client = new TmdbAiringClient(
        { ...runtime, language: () => language },
        new TmdbApiClient(),
        cache
    );

    const [a, b] = await Promise.all([
        client.getAiring(1399),
        client.getAiring(1399),
    ]);
    expect(a).not.toBeNull();
    expect(b).toEqual(a);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(read).toHaveBeenCalledTimes(1);
    expect(await client.getAiring(1399)).toEqual(a);
    expect(read).toHaveBeenCalledTimes(1);

    language = 'en-US';
    await client.getAiring(1399);
    expect(fetch).toHaveBeenCalledTimes(2);
});

it('asks again after a failure, and everything once told the TMDB cache was cleared', async () => {
    const fetch = jest
        .spyOn(globalThis, 'fetch')
        .mockImplementationOnce(async () => {
            throw new TypeError('offline');
        })
        .mockImplementation(async () => Response.json(show));
    const cache = new TmdbMemoryCache();
    const client = new TmdbAiringClient(runtime, new TmdbApiClient(), cache);

    expect(await client.getAiring(1399)).toBeNull();
    expect(await client.getAiring(1399)).not.toBeNull();
    expect(fetch).toHaveBeenCalledTimes(2);
    const read = jest.spyOn(cache, 'get');
    await client.getAiring(1399);
    expect(read).not.toHaveBeenCalled();

    client.forget();
    await client.getAiring(1399);
    expect(read).toHaveBeenCalledTimes(1);
});

it("turns stale when the disk's copy does, not six hours after reading it", async () => {
    const start = new Date('2026-11-22T18:00:00Z').getTime();
    jest.useFakeTimers({ now: start });
    const fetch = jest
        .spyOn(globalThis, 'fetch')
        .mockImplementation(async () => Response.json(show));
    const cache = new TmdbMemoryCache();
    await new TmdbAiringClient(runtime, new TmdbApiClient(), cache).getAiring(
        1399
    );

    // Another session reads the disk's copy an hour before it turns stale.
    const next = new TmdbAiringClient(runtime, new TmdbApiClient(), cache);
    jest.setSystemTime(start + TMDB_AIRING_CACHE_TTL_MS - 60 * 60 * 1000);
    await next.getAiring(1399);
    expect(fetch).toHaveBeenCalledTimes(1);
    jest.setSystemTime(start + TMDB_AIRING_CACHE_TTL_MS + 1);
    await next.getAiring(1399);
    expect(fetch).toHaveBeenCalledTimes(2);
});

it(`keeps the last ${TMDB_AIRING_RECENT} shows in memory, the oldest read again`, async () => {
    jest.spyOn(globalThis, 'fetch').mockImplementation(async () =>
        Response.json(show)
    );
    const cache = new TmdbMemoryCache(TMDB_AIRING_RECENT * 2);
    const client = new TmdbAiringClient(runtime, new TmdbApiClient(), cache);
    for (let id = 1; id <= TMDB_AIRING_RECENT + 1; id++)
        await client.getAiring(id);
    const read = jest.spyOn(cache, 'get');

    await client.getAiring(TMDB_AIRING_RECENT + 1);
    expect(read).not.toHaveBeenCalled();
    await client.getAiring(1);
    expect(read).toHaveBeenCalledTimes(1);
});

it('gives the answer it holds at once: none while asked, none once stale or with TMDB off', async () => {
    const start = new Date('2026-11-22T18:00:00Z').getTime();
    jest.useFakeTimers({ now: start });
    jest.spyOn(globalThis, 'fetch').mockImplementation(async () =>
        Response.json(show)
    );
    let enabled = true;
    const client = new TmdbAiringClient(
        { ...runtime, isEnabled: () => enabled },
        new TmdbApiClient(),
        new TmdbMemoryCache()
    );

    expect(client.peek(1399)).toBeUndefined();
    const asked = client.getAiring(1399);
    expect(client.peek(1399)).toBeUndefined();
    const answer = await asked;
    expect(client.peek(1399)).toEqual(answer);
    enabled = false;
    expect(client.peek(1399)).toBeUndefined();
    enabled = true;
    jest.setSystemTime(start + TMDB_AIRING_CACHE_TTL_MS + 1);
    expect(client.peek(1399)).toBeUndefined();
});
