import { signalStoreFeature, withHooks } from '@ngrx/signals';

/**
 * The keys where « Masquer les vus » kept each screen's choice (C109 1).
 * Nothing reads them since the button left (Hugo, 29 Nov 2026 at 03:05), and
 * Hugo had them erased from his profile (C348 a, 4 Dec 2026 at 13:36).
 */
export const RETIRED_HIDE_WATCHED_KEYS: readonly string[] = [
    'aurora-catalog-hide-watched-vod',
    'aurora-catalog-hide-watched-series',
];

/**
 * Forgets each of them still there: a start with nothing left to forget
 * writes nothing, and every other key stays. A storage that refuses keeps
 * them — nothing reads them — and never stops the start.
 */
export function forgetHideWatchedChoices(storage: Storage | null): void {
    if (!storage) return;
    for (const key of RETIRED_HIDE_WATCHED_KEYS) {
        try {
            if (storage.getItem(key) !== null) storage.removeItem(key);
        } catch {
            // Refused: the key stays where nothing reads it.
        }
    }
}

/** The renderer's `localStorage`, or null where it is missing or refused. */
export function rendererStorage(): Storage | null {
    try {
        return typeof localStorage === 'undefined' ? null : localStorage;
    } catch {
        return null;
    }
}

/**
 * Forgets them as the root Xtream store starts — with the workspace shell,
 * at each start of the app (C348 a, Hugo, 4 Dec 2026 at 13:36).
 */
export function withRetiredHideWatchedKeys() {
    return signalStoreFeature(
        withHooks({
            onInit(): void {
                forgetHideWatchedChoices(rendererStorage());
            },
        })
    );
}
