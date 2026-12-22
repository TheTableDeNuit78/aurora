import { hostedTmdbKey } from './hosted-tmdb-key';

const TMDB_API = 'https://api.themoviedb.org/3';
/** TMDB answers in well under a second; past 8 s it counts as failing. */
const TIMEOUT_MS = 8_000;

/**
 * 3R-PISTES-LANGUE-ORIGINE-TMDB: the original language TMDB gives a film or
 * a series (« fr »), by its number there — nothing else of the title is sent.
 * Null, and nothing asked, without a key or with TMDB off; null too for a
 * number TMDB does not know. Any other failure throws its HTTP status or the
 * network's error: never to be logged, it may name the address, key and all.
 */
export async function tmdbOriginalLanguage(
    type: 'movie' | 'series',
    tmdbId: number,
    key: string | null = hostedTmdbKey.get()
): Promise<string | null> {
    if (!key) return null;
    const url = new URL(
        `${TMDB_API}/${type === 'movie' ? 'movie' : 'tv'}/${tmdbId}`
    );
    // v4 read access tokens are JWTs sent as a Bearer header; v3 keys travel
    // as the api_key query param (as `TmdbApiClient` does).
    const bearer = key.startsWith('eyJ');
    if (!bearer) url.searchParams.set('api_key', key);
    const response = await fetch(url, {
        headers: {
            accept: 'application/json',
            ...(bearer ? { authorization: `Bearer ${key}` } : {}),
        },
        redirect: 'error',
        signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) {
        void response.body?.cancel().catch(() => undefined);
        if (response.status === 404) return null;
        throw new Error(`HTTP ${response.status}`);
    }
    const details = (await response.json()) as {
        original_language?: unknown;
    } | null;
    const language = details?.original_language;
    return typeof language === 'string' ? language : null;
}
