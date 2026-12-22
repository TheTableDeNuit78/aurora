/**
 * Keys the embedded MPV player kept in the main-process config file: its
 * frame-copy opt-in, its extra libmpv options and its auto-reconnect. That
 * player left the app with C318 c (Hugo, 3 Dec 2026); the settings bootstrap
 * deletes them at start, so the file keeps nothing that no code reads.
 */
export const RETIRED_STORE_KEYS: readonly string[] = [
    'EMBEDDED_MPV_FRAME_COPY',
    'EMBEDDED_MPV_EXTRA_OPTIONS',
    'EMBEDDED_MPV_AUTO_RECONNECT',
];

/** What it needs of the config store (`store.service.ts`). */
export interface RetiredKeysStore {
    has(key: string): boolean;
    delete(key: string): void;
}

/**
 * Deletes each retired key still in the file. Only those: a delete rewrites
 * the whole file, so a start with nothing left to forget writes nothing.
 */
export function forgetRetiredStoreKeys(target: RetiredKeysStore): void {
    for (const key of RETIRED_STORE_KEYS) {
        if (target.has(key)) target.delete(key);
    }
}
