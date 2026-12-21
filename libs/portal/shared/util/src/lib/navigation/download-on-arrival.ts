import { clearNavigationStateKeys } from './workspace-portal-navigation';

/**
 * A film opened from the Films showcase's download round (the old Aurora's
 * `.heroRond`, « Mettre ce film dans la file de téléchargement »): its detail
 * page presses its own download button once, when the film has loaded — the
 * one way IPTVnator starts a film's download, never a second one.
 */
export const DOWNLOAD_ON_ARRIVAL_STATE_KEY = 'downloadOnArrival';

/** The same navigation state, asking the detail page to download on arrival. */
export function withDownloadOnArrival(
    state: Record<string, unknown> | undefined
): Record<string, unknown> {
    return { ...(state ?? {}), [DOWNLOAD_ON_ARRIVAL_STATE_KEY]: true };
}

/** Whether a navigation state asks the detail page to download on arrival. */
export function readDownloadOnArrival(state: unknown): boolean {
    return (
        !!state &&
        typeof state === 'object' &&
        (state as Record<string, unknown>)[DOWNLOAD_ON_ARRIVAL_STATE_KEY] ===
            true
    );
}

/**
 * Forgets the request on the current history entry once served: coming back
 * to the page (Back, Forward) opens it, it never downloads again on its own.
 */
export function clearDownloadOnArrival(): void {
    clearNavigationStateKeys([DOWNLOAD_ON_ARRIVAL_STATE_KEY]);
}
