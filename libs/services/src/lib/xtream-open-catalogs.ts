import { InjectionToken } from '@angular/core';

/** What the day's update reads and calls of an open Xtream store (R5-cache). */
export interface XtreamOpenCatalog {
    playlistId(): string | null;
    /** The open account's fields, in memory only (`withPortal`). */
    updatePlaylist(updates: { updateDate: number }): void;
    reloadCategories(): Promise<void>;
    reloadCachedContent(): Promise<void>;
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
