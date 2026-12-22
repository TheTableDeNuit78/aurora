import type { XtreamDailyRefreshService } from '@iptvnator/services';

/** What the reload reads of the Xtream store. */
export interface CatalogReloadStore {
    playlistId(): string | null;
    /** The open account's fields, in memory only (`withPortal`). */
    updatePlaylist(updates: { updateDate: number }): void;
    reloadCategories(): Promise<void>;
    reloadCachedContent(): Promise<void>;
}

/**
 * R5-cache (C207 b; « Actualiser », C216 a): the day's update and
 * « Actualiser » change an account's catalogs in place, in the database. When
 * that account is the one open, its lists read them again — the same silent
 * reload as a content-language change: the categories, then the rows a visit
 * already read; no loading screen, and the selection stays (the ids are
 * kept). A reload asked while the account is still being opened waits for it
 * (`reloadAfterInitialization`, `with-content.feature.ts`).
 *
 * R5-cache-vide: the open account first takes the day its update wrote. Its
 * route re-opens an account whose day moved (`shouldBootstrapXtreamPlaylist`:
 * IPTVnator's refresh deleted and re-imported it) — `resetStore`, the grid's
 * skeleton for 60 to 240 ms, at each « Actualiser » and each day's update
 * while Films, Séries or Direct was open (e2e-r5-f, 6 times out of 6). Told
 * here, synchronously, before the playlists' store is, the route finds the
 * day it holds.
 *
 * Returns the way to stop listening.
 */
export function reloadOnCatalogChange(
    updates: Pick<XtreamDailyRefreshService, 'observeUpdates'>,
    store: CatalogReloadStore
): () => void {
    return updates.observeUpdates(({ playlistId, updateDate, changed }) => {
        if (store.playlistId() !== playlistId) return;
        if (updateDate !== undefined) store.updatePlaylist({ updateDate });
        if (!changed) return;
        // Both log their own failure.
        void store
            .reloadCategories()
            .then(() => store.reloadCachedContent())
            .catch(() => undefined);
    });
}
