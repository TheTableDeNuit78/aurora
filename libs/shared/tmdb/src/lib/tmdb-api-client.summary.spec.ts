import { TmdbApiClient, TmdbApiError } from './tmdb-api-client';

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

    it("leaves the sheet's full details as they were", async () => {
        await new TmdbApiClient().getMovieDetails(12, 'fr-FR', 'key');
        expect(asked[0].pathname).toBe('/3/movie/12');
        expect(asked[0].searchParams.get('append_to_response')).toBe(
            'credits,videos,recommendations,release_dates,images'
        );
    });
});
