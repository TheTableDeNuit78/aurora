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
    tell(listeners, 'catalog-imported');
}

/**
 * 3R-TEL-CATALOGUE: any change of a stored catalog — the live channels, a
 * title removed or changed, a category renamed, not only new films — so the
 * copy the phone keeps follows at once, never 6 h later.
 */
const changeListeners = new Set<() => void>();

export function onCatalogChanged(next: () => void): () => void {
    changeListeners.add(next);
    return () => {
        changeListeners.delete(next);
    };
}

export function signalCatalogChanged(): void {
    tell(changeListeners, 'catalog-changed');
}

/**
 * 3R-ECOUTE-COMPTE-SUPPRIME: an account was deleted (or all of them), once
 * the worker answered. The French-sound listening stops reading its sheets
 * before the next one, not hours later.
 */
const removalListeners = new Set<() => void>();

export function onAccountsRemoved(next: () => void): () => void {
    removalListeners.add(next);
    return () => {
        removalListeners.delete(next);
    };
}

export function signalAccountsRemoved(): void {
    tell(removalListeners, 'accounts-removed');
}

function tell(to: ReadonlySet<() => void>, name: string): void {
    for (const listener of [...to]) {
        try {
            listener();
        } catch (error) {
            // One listener's failure never keeps the next one from hearing it.
            console.warn(`[${name}] listener failed:`, error);
        }
    }
}
