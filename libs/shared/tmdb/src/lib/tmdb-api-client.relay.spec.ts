import { TmdbApiClient, TmdbApiError, isTmdbNotFound } from './tmdb-api-client';
import { setTmdbRelay, type TmdbRelay } from './tmdb-relay';

const SERVER = 'http://192.168.1.10:4334/api';

describe('TmdbApiClient through the PC (3R-TEL-ACTEUR-TMDB-F5)', () => {
    const realFetch = globalThis.fetch;
    let calls: { url: string; init: RequestInit }[];
    let status: number;

    function relay(headers: Record<string, string> = {}) {
        const installed: TmdbRelay & { unavailable: jest.Mock } = {
            baseUrl: `${SERVER}/tmdb/3`,
            headers: () => headers,
            unavailable: jest.fn(),
        };
        setTmdbRelay(installed);
        return installed;
    }

    beforeEach(() => {
        calls = [];
        status = 200;
        globalThis.fetch = jest.fn(
            async (input: RequestInfo | URL, init?: RequestInit) => {
                calls.push({ url: String(input), init: init ?? {} });
                return new Response(JSON.stringify({ id: 31 }), { status });
            }
        ) as typeof fetch;
    });

    afterEach(() => {
        globalThis.fetch = realFetch;
        setTmdbRelay(null);
    });

    it('asks the server, without api_key nor a TMDB token, when the device has no key', async () => {
        relay();
        await new TmdbApiClient().getPersonDetails(31, 'fr-FR', '');
        const [{ url, init }] = calls;
        expect(url.startsWith(SERVER)).toBe(true);
        expect(url).not.toContain('api_key');
        expect(url).toBe(
            `${SERVER}/tmdb/3/person/31?language=fr-FR&append_to_response=combined_credits%2Ctranslations`
        );
        expect(init.headers).toEqual({ accept: 'application/json' });
        expect(init.redirect).toBe('error');
    });

    it("sends only the server's own access header, never a TMDB key", async () => {
        relay({ Authorization: 'Bearer 123456' });
        await new TmdbApiClient().searchMovie('Alien', 1979, 'fr-FR', '');
        const [{ url, init }] = calls;
        expect(url).toBe(
            `${SERVER}/tmdb/3/search/movie?query=Alien&language=fr-FR&year=1979`
        );
        expect(init.headers).toEqual({
            accept: 'application/json',
            Authorization: 'Bearer 123456',
        });
    });

    it('stays on TMDB with a key of its own, as before', async () => {
        const installed = relay();
        await new TmdbApiClient().getPersonDetails(31, 'fr-FR', 'key');
        await new TmdbApiClient().getPersonDetails(31, 'fr-FR', 'eyJtoken');
        expect(calls.map(({ url }) => url)).toEqual([
            'https://api.themoviedb.org/3/person/31?language=fr-FR&append_to_response=combined_credits%2Ctranslations&api_key=key',
            'https://api.themoviedb.org/3/person/31?language=fr-FR&append_to_response=combined_credits%2Ctranslations',
        ]);
        expect(calls[1].init.headers).toEqual({
            accept: 'application/json',
            authorization: 'Bearer eyJtoken',
        });
        expect(installed.unavailable).not.toHaveBeenCalled();
    });

    it('stays on TMDB without a relay (the PC itself), as before', async () => {
        await new TmdbApiClient().getPersonDetails(31, 'fr-FR', '');
        expect(calls.map(({ url }) => url)).toEqual([
            'https://api.themoviedb.org/3/person/31?language=fr-FR&append_to_response=combined_credits%2Ctranslations&api_key=',
        ]);
    });

    it('checks a typed key on TMDB itself, never through the PC', async () => {
        relay();
        status = 401;
        expect(await new TmdbApiClient().validateApiKey('')).toBe(false);
        expect(calls.map(({ url }) => url)).toEqual([
            'https://api.themoviedb.org/3/configuration?api_key=',
        ]);
    });

    it('keeps the verdicts: 404 is not found, 503 asks the PC again', async () => {
        const installed = relay();
        status = 404;
        const notFound = await new TmdbApiClient()
            .getPersonDetails(31, 'fr-FR', '')
            .catch((error: unknown) => error);
        expect(isTmdbNotFound(notFound)).toBe(true);
        expect(installed.unavailable).not.toHaveBeenCalled();
        status = 503;
        const off = await new TmdbApiClient()
            .getPersonDetails(31, 'fr-FR', '')
            .catch((error: unknown) => error);
        expect(off).toBeInstanceOf(TmdbApiError);
        expect((off as TmdbApiError).status).toBe(503);
        expect(installed.unavailable).toHaveBeenCalledTimes(1);
    });

    it('passes the abort signal to the server call', async () => {
        relay();
        const abort = new AbortController();
        await new TmdbApiClient(abort.signal).getPersonBiography(
            31,
            'fr-FR',
            ''
        );
        expect(calls[0].init.signal).toBe(abort.signal);
    });
});
