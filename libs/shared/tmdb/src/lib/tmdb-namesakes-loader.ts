/**
 * C204 c: only a search that carries a provider's sheet or poster parts
 * namesakes; keep the module (and the matcher it imports) off startup.
 */
export function loadTmdbNamesakes() {
    return import('./tmdb-namesakes');
}
