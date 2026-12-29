import { TmdbApiClient } from './tmdb-api-client';
import { TmdbIdResolver } from './tmdb-id-resolver';
import { TmdbMemoryCache } from './tmdb-memory-cache';
import { TmdbMetadataClient } from './tmdb-metadata-client';

// C204 c + S2-17-fiche (Hugo, 29 Nov 2026 at 18:48: « c, puis d »): the sheet
// parts namesakes — the provider's sheet first (director, length), then its
// poster, else nothing.
const ODYSSEY: Record<
    number,
    { director: string; runtime: number; poster: string; votes: number }
> = {
    1368337: {
        director: 'Christopher Nolan',
        runtime: 172,
        poster: '/nolan.jpg',
        votes: 900,
    },
    1698863: {
        director: 'Marcel Walz',
        runtime: 86,
        poster: '/asylum.jpg',
        votes: 3,
    },
    1756234: {
        director: 'Sam Humphreys',
        runtime: 92,
        poster: '/humphreys.jpg',
        votes: 1,
    },
};
const QUERY = { title: 'FR - The Odyssey (2026)', year: 2026 };
const POSTER = (file: string) => `https://image.tmdb.org/t/p/w500${file}`;

afterEach(() => jest.restoreAllMocks());

// The codeur's own cases (below the 5's) may make some files fail or serve a
// file the search never names; the 5's cases call it without options.
function sheetClient(
    options: { failing?: number[]; files?: Record<number, object> } = {}
) {
    const runtime = {
        isEnabled: () => true,
        apiKey: () => 'test-key',
        language: () => 'en-US',
        appLanguage: () => 'en',
    };
    const api = new TmdbApiClient();
    const cache = new TmdbMemoryCache();
    const fetch = jest
        .spyOn(globalThis, 'fetch')
        .mockImplementation(async (input) => {
            const path = new URL(String(input)).pathname;
            const asked = Number(path.split('/')[3]);
            if (options.failing?.includes(asked)) {
                return Response.json(
                    { status_message: 'Down' },
                    { status: 503 }
                );
            }
            if (options.files?.[asked]) {
                return Response.json(options.files[asked]);
            }
            if (path === '/3/search/movie') {
                return Response.json({
                    results: Object.keys(ODYSSEY).map((key) => ({
                        id: Number(key),
                        title: 'The Odyssey',
                        original_title: 'The Odyssey',
                        original_language: 'en',
                        release_date: '2026-07-17',
                        vote_count: ODYSSEY[Number(key)].votes,
                        poster_path: ODYSSEY[Number(key)].poster,
                    })),
                });
            }
            const id = Number(path.split('/')[3]);
            const film = ODYSSEY[id];
            return Response.json({
                id,
                title: 'The Odyssey',
                original_title: 'The Odyssey',
                original_language: 'en',
                overview: 'An overview',
                release_date: '2026-07-17',
                runtime: film.runtime,
                poster_path: film.poster,
                credits: {
                    cast: [],
                    crew: [{ job: 'Director', name: film.director }],
                },
                // The real answer to `append_to_response=…,release_dates` always
                // carries it; without it the kept page reads as a legacy row and
                // is fetched again (`fetchDetails`).
                release_dates: { results: [] },
            });
        });
    const metadata = new TmdbMetadataClient(
        runtime,
        api,
        cache,
        new TmdbIdResolver(runtime, api, cache)
    );
    const paths = () =>
        fetch.mock.calls.map(([input]) => new URL(String(input)).pathname);
    const filesAsked = () =>
        paths()
            .filter((path) => path.startsWith('/3/movie/'))
            .sort();
    const searched = () =>
        fetch.mock.calls
            .map(([input]) => new URL(String(input)))
            .filter((url) => url.pathname === '/3/search/movie')
            .map((url) => url.searchParams.get('query'));
    return { metadata, paths, filesAsked, searched, cache };
}

it('takes the namesake whose director and length the provider sheet states, and keeps the verdict', async () => {
    const { metadata, paths, filesAsked, cache } = sheetClient();
    // The rows are kept, and none is waited for: the base never says so.
    const keep = cache.set.bind(cache);
    jest.spyOn(cache, 'set').mockImplementation((entry) => {
        void keep(entry);
        return new Promise<void>(() => undefined);
    });
    const sheet = {
        ...QUERY,
        providerSheet: { director: 'Christopher Nolan', duration: '02:52:00' },
    };
    expect((await metadata.enrichMovie(sheet))?.id).toBe(1368337);
    expect(filesAsked()).toEqual([
        '/3/movie/1368337',
        '/3/movie/1698863',
        '/3/movie/1756234',
    ]);
    const asked = paths().length;
    expect((await metadata.enrichMovie(sheet))?.id).toBe(1368337);
    expect(paths().length).toBe(asked);
});

it('takes the namesake whose TMDB poster the provider shows, asking no namesake file', async () => {
    const fromSheet = sheetClient();
    const bySheet = await fromSheet.metadata.enrichMovie({
        ...QUERY,
        providerSheet: { movie_image: POSTER('/humphreys.jpg') },
    });
    expect(bySheet?.id).toBe(1756234);
    expect(fromSheet.filesAsked()).toEqual(['/3/movie/1756234']);
    jest.restoreAllMocks();
    const fromList = sheetClient();
    const byList = await fromList.metadata.enrichMovie({
        ...QUERY,
        providerSheet: {},
        providerPoster: POSTER('/asylum.jpg'),
    });
    expect(byList?.id).toBe(1698863);
    expect(fromList.filesAsked()).toEqual(['/3/movie/1698863']);
});

it('takes nothing when nothing parts them — never the most voted', async () => {
    const { metadata } = sheetClient();
    expect(
        await metadata.enrichMovie({
            ...QUERY,
            providerSheet: { director: 'Someone Else' },
        })
    ).toBeNull();
    expect(
        await metadata.enrichMovie({ ...QUERY, providerSheet: 'not a sheet' })
    ).toBeNull();
    expect(await metadata.enrichMovie(QUERY)).toBeNull();
});

it("never lends one sheet's verdict to another sheet of the same name", async () => {
    const { metadata } = sheetClient();
    expect(await metadata.enrichMovie(QUERY)).toBeNull();
    expect(
        (
            await metadata.enrichMovie({
                ...QUERY,
                providerSheet: { director: 'Christopher Nolan' },
            })
        )?.id
    ).toBe(1368337);
    expect(
        (
            await metadata.enrichMovie({
                ...QUERY,
                providerPoster: POSTER('/asylum.jpg'),
            })
        )?.id
    ).toBe(1698863);
    expect(await metadata.enrichMovie(QUERY)).toBeNull();
});

// The codeur's cases.

const SIMPLE_KEY = 'title:the odyssey|year:2026|v5';

it('searches « The Odyssey »: the cleaner drops the provider prefix and release tag', async () => {
    const { metadata, searched } = sheetClient();
    await metadata.enrichMovie({
        ...QUERY,
        providerSheet: { director: 'Christopher Nolan' },
    });
    expect(searched()).toEqual(['The Odyssey']);
});

it('keeps a parted verdict off the simple key, which still holds the plain search miss', async () => {
    const { metadata, cache } = sheetClient();
    expect(
        (
            await metadata.enrichMovie({
                ...QUERY,
                providerSheet: { director: 'Christopher Nolan' },
            })
        )?.id
    ).toBe(1368337);
    expect(await cache.get('movie', SIMPLE_KEY, 'en-US')).toMatchObject({
        tmdbId: null,
    });
    // The sheet's own row, its facts set before the version tag so a
    // version's cleanup (`LIKE 'title:%|year:%|v5'`) drops it too.
    expect(
        await cache.get(
            'movie',
            'title:the odyssey|year:2026|sheet:[null,["Christopher Nolan"],null,null,null]|v5',
            'en-US'
        )
    ).toMatchObject({ tmdbId: 1368337 });
});

it('runs the plain search when the sheet and the poster state nothing that parts', async () => {
    const { metadata, searched, filesAsked } = sheetClient();
    expect(await metadata.enrichMovie(QUERY)).toBeNull();
    for (const sheet of [
        null,
        {},
        'not a sheet',
        42,
        [],
        { director: '', duration: '' },
    ]) {
        expect(
            await metadata.enrichMovie({
                ...QUERY,
                providerSheet: sheet,
                providerPoster: 'http://provider.example/odyssey.jpg',
            })
        ).toBeNull();
    }
    // One search in all: each of these reads the plain miss, none asks a file.
    expect(searched()).toEqual(['The Odyssey']);
    expect(filesAsked()).toEqual([]);
});

it('never throws when TMDB fails, and keeps no verdict built on a file that failed', async () => {
    const failing = sheetClient({ failing: [1756234] });
    const humphreys = {
        ...QUERY,
        providerSheet: { director: 'Sam Humphreys' },
    };
    expect(
        (
            await failing.metadata.enrichMovie({
                ...QUERY,
                providerSheet: { director: 'Christopher Nolan' },
            })
        )?.id
    ).toBe(1368337);
    expect(await failing.metadata.enrichMovie(humphreys)).toBeNull();
    const searches = failing.searched().length;
    // Not kept: the next opening searches again rather than read a miss.
    expect(await failing.metadata.enrichMovie(humphreys)).toBeNull();
    expect(failing.searched().length).toBe(searches + 1);
    jest.restoreAllMocks();
    const offline = sheetClient();
    jest.spyOn(globalThis, 'fetch').mockRejectedValue(
        new TypeError('Failed to fetch')
    );
    expect(
        await offline.metadata.enrichMovie({
            ...QUERY,
            providerSheet: { director: 'Christopher Nolan' },
        })
    ).toBeNull();
    expect(
        await offline.metadata.enrichMovie({
            ...QUERY,
            providerPoster: POSTER('/asylum.jpg'),
        })
    ).toBeNull();
});

it("parts a tie when the provider's own TMDB id names a film of another year", async () => {
    const stale = {
        id: 4242,
        title: 'The Odyssey',
        original_title: 'The Odyssey',
        original_language: 'en',
        overview: 'Another film',
        release_date: '1997-05-18',
        release_dates: { results: [] },
        credits: { cast: [], crew: [] },
    };
    const { metadata } = sheetClient({ files: { 4242: stale } });
    const sheet = { tmdb_id: '4242', director: 'Marcel Walz' };
    expect(
        (
            await metadata.enrichMovie({
                ...QUERY,
                tmdbId: 4242,
                providerSheet: sheet,
            })
        )?.id
    ).toBe(1698863);
    // Without the sheet, as before: nothing beats the stale id, which stays.
    expect((await metadata.enrichMovie({ ...QUERY, tmdbId: 4242 }))?.id).toBe(
        4242
    );
});
