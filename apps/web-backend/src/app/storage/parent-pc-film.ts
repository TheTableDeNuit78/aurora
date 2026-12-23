import {
    parseAuroraPcFilm,
    type AuroraPcFilm,
} from '@iptvnator/shared/interfaces/aurora-pc-film';

export interface ParentPcFilm {
    /** True when `data` was the PC's film (taken), false for anything else. */
    receive(data: unknown): boolean;
    /** The film the PC plays now; for `createWebBackendApp({ pcFilm })`. */
    film(): AuroraPcFilm | null;
}

/**
 * Idea 174: the film or episode the PC plays, as its page gave it, for its
 * phone's Home; in this process's memory only, gone with it.
 */
export function createParentPcFilm(): ParentPcFilm {
    let current: AuroraPcFilm | null = null;
    return {
        receive(data) {
            if (!data || typeof data !== 'object' || !('pcFilm' in data))
                return false;
            current = parseAuroraPcFilm((data as { pcFilm: unknown }).pcFilm);
            return true;
        },
        film: () => current,
    };
}
