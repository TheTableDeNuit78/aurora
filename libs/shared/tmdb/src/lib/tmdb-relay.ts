/**
 * 3R-TEL-ACTEUR-TMDB-F5 (Hugo, 8 Dec 2026 at 02:50 and 02:59: « au
 * téléphone, la fiche acteur passe par le TMDB du PC, la clé reste au PC »).
 * A phone with no TMDB key of its own asks its PC's server, which adds the
 * PC's key. Installed by the phone only, while its PC lends TMDB; never on
 * the PC itself, never for a device that has its own key.
 */
export interface TmdbRelay {
    /** The server's TMDB route, absolute: `<api>/tmdb/3`. */
    readonly baseUrl: string;
    /**
     * The server's own headers for `url` (its access code), never a TMDB
     * key; throws when this device may not call it now.
     */
    headers(url: string): Record<string, string>;
    /** The server answered 503: TMDB may be off on the PC now. */
    unavailable(): void;
}

let installed: TmdbRelay | null = null;

/** The relay while the PC lends TMDB, else null (TMDB in direct). */
export function tmdbRelay(): TmdbRelay | null {
    return installed;
}

export function setTmdbRelay(relay: TmdbRelay | null): void {
    installed = relay;
}
