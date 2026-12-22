/**
 * A film or series catalog was just saved: the French-sound listening
 * (C142 a) reads the new titles' sheets soon after, not an hour later — an
 * account added, or refreshed, is listened to as soon as its import ends —
 * and the cards' French names (C144 a) are asked of TMDB just as soon.
 * Kept apart from both, so the IPC handlers that signal it load nothing more.
 */
const listeners = new Set<() => void>();

export function onCatalogImported(next: () => void): () => void {
    listeners.add(next);
    return () => {
        listeners.delete(next);
    };
}

export function signalCatalogImported(): void {
    for (const listener of [...listeners]) {
        try {
            listener();
        } catch (error) {
            // One listener's failure never keeps the next one from hearing it.
            console.warn('[catalog-imported] listener failed:', error);
        }
    }
}
