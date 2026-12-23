/** TMDB's API, fixed here: never taken from the request. */
export const TMDB_UPSTREAM = 'https://api.themoviedb.org/3';

const ID = '[1-9]\\d{0,9}';
const KIND = '(?:movie|tv)';

/**
 * 3R-TEL-ACTEUR-TMDB-F5: the closed list of what the app asks TMDB
 * (`libs/shared/tmdb/src/lib/tmdb-api-client.ts`, its only `fetch`). Ids
 * are digits only: no dot, slash, percent sign or letter can reach TMDB.
 */
const TMDB_PROXY_PATHS: readonly RegExp[] = [
    new RegExp('^/search/(?:movie|tv|person)$'),
    new RegExp(`^/${KIND}/${ID}$`),
    new RegExp(`^/${KIND}/${ID}/images$`),
    new RegExp(`^/movie/${ID}/credits$`),
    new RegExp(`^/tv/${ID}/season/\\d{1,4}$`),
    new RegExp(`^/collection/${ID}$`),
    new RegExp(`^/trending/${KIND}/week$`),
    new RegExp(`^/discover/${KIND}$`),
    new RegExp(`^/watch/providers/${KIND}$`),
    new RegExp(`^/person/${ID}$`),
    /^\/configuration$/,
];

/** True for a path (after `/tmdb/3`, before `?`) the app uses. */
export function isTmdbProxyPath(path: string): boolean {
    return TMDB_PROXY_PATHS.some((pattern) => pattern.test(path));
}
