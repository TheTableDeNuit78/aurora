import { InjectionToken } from '@angular/core';

/** What the day's update reads and calls of an open Xtream store (R5-cache). */
export interface XtreamOpenCatalog {
    playlistId(): string | null;
    /** The open account's fields, in memory only (`withPortal`). */
    updatePlaylist(updates: { updateDate: number }): void;
    reloadCategories(): Promise<void>;
    reloadCachedContent(): Promise<void>;
    /** Its lists did not load (`withContent`): an error shows instead. */
    isContentBlocked?(): boolean;
    contentInitBlockReason?(): string | null;
    /** As « Réessayer » does. */
    retryContentInitialization?(): Promise<void>;
    isContentInitialized?(): boolean;
    portalStatus?(): string;
    /** The page on screen (null: no list), and what became of each list. */
    openScope?(): 'live' | 'vod' | 'series' | 'search' | null;
    contentLoadStateByType?(): Record<'live' | 'vod' | 'series', string>;
}

/**
 * Whether a store whose lists did not load asks again by itself: a load that
 * failed, or a provider out of reach. Never for a verdict of the provider
 * (expired, inactive, too large) nor a cancelled import.
 */
export function asksCatalogAgain(
    store: Pick<
        XtreamOpenCatalog,
        'isContentBlocked' | 'contentInitBlockReason'
    >
): boolean {
    if (!store.isContentBlocked?.()) return false;
    const reason = store.contentInitBlockReason?.() ?? 'error';
    return reason === 'error' || reason === 'unavailable';
}

/**
 * R-octets-initiaux (R5-cache): the Xtream stores built, where the day's
 * update and « Actualiser » find the open account. Only this set is on the
 * startup files; the update itself (`@iptvnator/services/xtream-daily-refresh`)
 * and what it does to the open account (`tellOpenCatalogs`) load with it — a
 * relay service here weighed 578 bytes of the web's first load, the store's
 * listener 287 more (30 Nov 2026).
 */
export const XTREAM_OPEN_CATALOGS = new InjectionToken<Set<XtreamOpenCatalog>>(
    'XTREAM_OPEN_CATALOGS',
    { providedIn: 'root', factory: () => new Set() }
);
