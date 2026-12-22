import { InjectionToken } from '@angular/core';
import type { XtreamCatalogUpdateOutcome } from '@iptvnator/shared/interfaces';

/**
 * Runs an account's waited searches again once « Préparer » updated it, and
 * says what arrived once `shown` is over (its « à jour » toast gone: one
 * toast at a time). Never throws; resolves nothing.
 */
export type WaitedSearchesAfterUpdate = (
    playlistId: string,
    outcome: XtreamCatalogUpdateOutcome,
    shown: Promise<unknown>
) => void;

/**
 * Idea 15, « Me prévenir quand il arrive » (Hugo, 17 Nov 2026 at 12:27: « me
 * prévenir quand il arrive à un titre attendu »): the day's update runs the
 * waited searches itself; « Préparer » lives in a playlist library and the
 * search and its toast in the app (Nx boundaries), hence a token. The app
 * gives a loader, so none of it is on the startup path. With none (null),
 * the next opening of the search, or the next day's update, catches up.
 */
export const WAITED_SEARCHES_AFTER_UPDATE =
    new InjectionToken<WaitedSearchesAfterUpdate | null>(
        'WAITED_SEARCHES_AFTER_UPDATE',
        { factory: () => null }
    );
