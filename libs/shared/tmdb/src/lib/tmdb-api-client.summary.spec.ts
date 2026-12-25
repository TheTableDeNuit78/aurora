import { TmdbApiClient, TmdbApiError } from './tmdb-api-client';
import { getPlatforms, getPlatformTitles } from './tmdb-people-and-platforms';

// C161 c (Hugo, 28 Nov 2026 at 01:30: « 161 C »): a title the French-names
// pass matched before its poster was kept is asked once by its TMDB number,
// for its name and its poster only — the film alone, nothing appended (a
// series: `getTvAiring`, already alone). The sheet's full details still
// append what the sheet shows.
describe('TmdbApiClient — the film alone (C161 c)', () => {
    const realFetch = globalThis.fetch;
    let asked: URL[];

    beforeEach(() => {
        asked = [];
        globalThis.fetch = jest.fn(async (input: RequestInfo | URL) => {
            const url = new URL(String(input));
            asked.push(url);
            return new Response(
                JSON.stringify(
                    url.pathname.endsWith('/404')
                        ? { status_code: 34 }
                        : {
                              id: 12,
                              title: 'Le Monde de Nemo',
                              poster_path: '/nemo.jpg',
                          }
                ),
                { status: url.pathname.endsWith('/404') ? 404 : 200 }
            );
        }) as typeof fetch;
    });

    afterEach(() => {
        globalThis.fetch = realFetch;
    });

    it('asks /movie/{id} in that language, with nothing appended', async () => {
        await expect(
            new TmdbApiClient().getMovieSummary(12, 'fr-FR', 'key')
        ).resolves.toEqual({
            id: 12,
            title: 'Le Monde de Nemo',
            poster_path: '/nemo.jpg',
        });
        expect(asked).toHaveLength(1);
        expect(asked[0].pathname).toBe('/3/movie/12');
        expect(Object.fromEntries(asked[0].searchParams)).toEqual({
            language: 'fr-FR',
            api_key: 'key',
        });
    });

    it('lets a 404 go up as TMDB said it, for the caller to read a miss', async () => {
        await expect(
            new TmdbApiClient().getMovieSummary(404, 'fr-FR', 'key')
        ).rejects.toMatchObject({ name: TmdbApiError.name, status: 404 });
    });

    // Idea 65: what a platform has in France, the most popular first.
    it('asks the platforms of a country, then a page of what one of them has', async () => {
        const api = new TmdbApiClient();
        await getPlatforms(api, 'tv', 'FR', 'fr-FR', 'key');
        await getPlatformTitles(
            api,
            'movie',
            { providers: [8, 1796], region: 'FR', page: 3 },
            'fr-FR',
            'key'
        );
        expect(asked.map((url) => url.pathname)).toEqual([
            '/3/watch/providers/tv',
            '/3/discover/movie',
        ]);
        expect(asked[0].searchParams.get('watch_region')).toBe('FR');
        expect(Object.fromEntries(asked[1].searchParams)).toEqual({
            language: 'fr-FR',
            sort_by: 'popularity.desc',
            watch_region: 'FR',
            with_watch_providers: '8|1796',
            page: '3',
            api_key: 'key',
        });
    });

    it("leaves the sheet's full details as they were", async () => {
        await new TmdbApiClient().getMovieDetails(12, 'fr-FR', 'key');
        expect(asked[0].pathname).toBe('/3/movie/12');
        expect(asked[0].searchParams.get('append_to_response')).toBe(
            'credits,videos,recommendations,release_dates,images,translations'
        );
    });
});

// 3B-TITRES-TMDB: every poster TMDB keeps for a title, to part namesakes by
// the provider's poster.
describe('TmdbApiClient — every poster of a title (3B-TITRES-TMDB)', () => {
    const realFetch = globalThis.fetch;
    let asked: URL[];

    beforeEach(() => {
        asked = [];
        globalThis.fetch = jest.fn(async (input: RequestInfo | URL) => {
            const url = new URL(String(input));
            asked.push(url);
            return new Response(
                JSON.stringify({
                    id: 125988,
                    backdrops: [{ file_path: '/backdrop.jpg' }],
                    posters: [
                        { file_path: '/fr.jpg', iso_639_1: 'fr' },
                        { file_path: '/xx.jpg', iso_639_1: null },
                        { file_path: null },
                    ],
                }),
                { status: url.pathname.endsWith('/404/images') ? 404 : 200 }
            );
        }) as typeof fetch;
    });

    afterEach(() => {
        globalThis.fetch = realFetch;
    });

    it('asks /{type}/{id}/images in no language, and keeps the poster files only', async () => {
        const client = new TmdbApiClient();
        await expect(
            client.getPosterFiles('tv', 125988, 'key')
        ).resolves.toEqual(['/fr.jpg', '/xx.jpg']);
        await client.getPosterFiles('movie', 1283515, 'key');
        expect(asked.map((url) => url.pathname)).toEqual([
            '/3/tv/125988/images',
            '/3/movie/1283515/images',
        ]);
        expect(Object.fromEntries(asked[0].searchParams)).toEqual({
            api_key: 'key',
        });
    });

    it('lets a 404 go up, for the caller to read a namesake gone', async () => {
        await expect(
            new TmdbApiClient().getPosterFiles('movie', 404, 'key')
        ).rejects.toMatchObject({ name: TmdbApiError.name, status: 404 });
    });
});

// C204 d: who made a title, for the rows of the TMDB correction.
describe('TmdbApiClient — who made a title (C204 d)', () => {
    const realFetch = globalThis.fetch;
    let asked: URL[];

    beforeEach(() => {
        asked = [];
        globalThis.fetch = jest.fn(async (input: RequestInfo | URL) => {
            const url = new URL(String(input));
            asked.push(url);
            const body = url.pathname.endsWith('/movie/12/credits')
                ? {
                      crew: [
                          { job: 'Director', name: 'Joel Coen' },
                          { job: 'Writer', name: 'Someone Else' },
                          { job: 'Director', name: ' Ethan Coen ' },
                          { job: 'Director', name: 'Joel Coen' },
                      ],
                  }
                : url.pathname.endsWith('/tv/7')
                  ? {
                        created_by: [
                            { name: 'Vince Gilligan' },
                            { name: '  ' },
                            { name: null },
                        ],
                    }
                  : { status_code: 34 };
            return new Response(JSON.stringify(body), {
                status: url.pathname.endsWith('/404/credits') ? 404 : 200,
            });
        }) as typeof fetch;
    });

    afterEach(() => {
        globalThis.fetch = realFetch;
    });

    it("asks a film's credits alone and keeps its directors, once each", async () => {
        await expect(
            new TmdbApiClient().getMakers('movie', 12, 'key')
        ).resolves.toEqual(['Joel Coen', 'Ethan Coen']);
        expect(asked.map((url) => url.pathname)).toEqual([
            '/3/movie/12/credits',
        ]);
        expect(Object.fromEntries(asked[0].searchParams)).toEqual({
            api_key: 'key',
        });
    });

    it("asks a series alone and keeps its creators' names", async () => {
        await expect(
            new TmdbApiClient().getMakers('tv', 7, 'key')
        ).resolves.toEqual(['Vince Gilligan']);
        expect(asked.map((url) => url.pathname)).toEqual(['/3/tv/7']);
    });

    it('lets an error go up, for the dialog to ask again later', async () => {
        await expect(
            new TmdbApiClient().getMakers('movie', 404, 'key')
        ).rejects.toMatchObject({ name: TmdbApiError.name, status: 404 });
    });
});
