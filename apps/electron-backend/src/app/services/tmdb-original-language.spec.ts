import { createHostedTmdbKey, hostedTmdbKey } from './hosted-tmdb-key';
import { tmdbOriginalLanguage } from './tmdb-original-language';

const V3_KEY = 'synthetic-v3-key';
const V4_TOKEN = 'eyJsynthetic.token';

describe('tmdbOriginalLanguage (3R-PISTES-LANGUE-ORIGINE-TMDB)', () => {
    const answer = jest.fn<Promise<Response>, [URL, RequestInit]>();
    const realFetch = globalThis.fetch;

    beforeEach(() => {
        answer.mockReset();
        globalThis.fetch = answer as unknown as typeof fetch;
    });

    afterEach(() => {
        globalThis.fetch = realFetch;
        hostedTmdbKey.set(null);
    });

    const says = (body: unknown, status = 200) =>
        answer.mockImplementation(
            async () => new Response(JSON.stringify(body), { status })
        );

    it("asks a film or a series by its number, with the PC page's key as TMDB takes it", async () => {
        says({ id: 101, original_language: 'fr' });

        await expect(tmdbOriginalLanguage('movie', 101, V3_KEY)).resolves.toBe(
            'fr'
        );
        await tmdbOriginalLanguage('series', 102, V4_TOKEN);

        const [[film, filmInit], [series, seriesInit]] = answer.mock.calls;
        expect(String(film)).toBe(
            `https://api.themoviedb.org/3/movie/101?api_key=${V3_KEY}`
        );
        expect(filmInit.headers).toEqual({ accept: 'application/json' });
        expect(String(series)).toBe('https://api.themoviedb.org/3/tv/102');
        expect(seriesInit.headers).toEqual({
            accept: 'application/json',
            authorization: `Bearer ${V4_TOKEN}`,
        });
        // The key never follows a redirect, and TMDB silent is not waited for.
        expect(filmInit.redirect).toBe('error');
        expect(filmInit.signal).toBeInstanceOf(AbortSignal);
    });

    it('asks nothing without a key or with TMDB off', async () => {
        await expect(tmdbOriginalLanguage('movie', 101)).resolves.toBeNull();
        expect(answer).not.toHaveBeenCalled();

        says({ original_language: 'fr' });
        hostedTmdbKey.set(V3_KEY);
        await expect(tmdbOriginalLanguage('movie', 101)).resolves.toBe('fr');
        hostedTmdbKey.set(null);
        await expect(tmdbOriginalLanguage('movie', 101)).resolves.toBeNull();
        expect(answer).toHaveBeenCalledTimes(1);
    });

    it('a number TMDB does not know, or an answer without a language, is no failure', async () => {
        says({ status_message: 'not found' }, 404);
        await expect(
            tmdbOriginalLanguage('movie', 101, V3_KEY)
        ).resolves.toBeNull();
        for (const body of [null, {}, { original_language: 7 }]) {
            says(body);
            await expect(
                tmdbOriginalLanguage('movie', 101, V3_KEY)
            ).resolves.toBeNull();
        }
    });

    it.each([401, 429, 500])(
        'an HTTP %s is a failure, told without the key',
        async (status) => {
            says({}, status);
            await expect(
                tmdbOriginalLanguage('movie', 101, V3_KEY)
            ).rejects.toThrow(new Error(`HTTP ${status}`));
        }
    );

    it('a key that is not one is never kept', () => {
        const kept = createHostedTmdbKey();
        expect(kept.get()).toBeNull();
        kept.set(V3_KEY);
        expect(kept.get()).toBe(V3_KEY);
        kept.set('two words');
        expect(kept.get()).toBeNull();
    });
});
