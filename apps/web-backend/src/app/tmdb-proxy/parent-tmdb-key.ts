import { isTmdbTransferKey } from '@iptvnator/shared/interfaces';

export interface ParentTmdbKey {
    /** True when `data` was the PC's key (taken), false for anything else. */
    receive(data: unknown): boolean;
    /** The PC's key now, or null; for `createWebBackendApp({ tmdbKey })`. */
    key(): string | null;
}

/**
 * 3R-TEL-ACTEUR-TMDB-F5: the PC's TMDB key, as its window gave it, kept in
 * this process's memory only: never written, never logged. Null until the
 * PC sends one, and again when it takes it back.
 */
export function createParentTmdbKey(): ParentTmdbKey {
    let current: string | null = null;
    return {
        receive(data) {
            if (!data || typeof data !== 'object' || !('tmdbKey' in data))
                return false;
            const value = (data as { tmdbKey: unknown }).tmdbKey;
            current = isTmdbTransferKey(value) ? value : null;
            return true;
        },
        key: () => current,
    };
}
