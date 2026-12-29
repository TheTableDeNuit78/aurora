import type { Injector } from '@angular/core';
import type {
    DatabaseService,
    SourceActivityService,
    XtreamPendingRestoreService,
} from '@iptvnator/services';
import {
    XTREAM_CONTENT_TYPES,
    type PlaylistMeta,
    type XtreamBackupRecentlyViewedItem,
    type XtreamContentType,
    type XtreamPendingRestoreState,
} from '@iptvnator/shared/interfaces';
import * as recovery from './xtream-refresh-recovery';

/** What parking needs from the refresh flow. */
export interface XtreamRefreshParkContext {
    readonly databaseService: DatabaseService;
    readonly pendingRestoreService: XtreamPendingRestoreService;
    readonly injector: Injector;
    readonly activity: SourceActivityService;
}

/**
 * Parks the user data the deletion of these catalogs would lose —
 * favorites, history, hidden categories — durably, before anything is
 * deleted, so the next import restores it. Loaded only when a refresh
 * empties something: like `./xtream-refresh-recovery`, it stays off the
 * startup path (C220 b moved it here from the refresh flow).
 */
export async function parkCatalogRecovery(
    {
        databaseService,
        pendingRestoreService,
        injector,
        activity,
    }: XtreamRefreshParkContext,
    item: PlaylistMeta,
    types: readonly XtreamContentType[]
): Promise<void> {
    // Idea 111: read before the deletion sends these statuses back to 'idle',
    // so the import that follows is not taken for the account's first.
    for (const type of types) {
        const status = await databaseService.getXtreamImportStatus(
            item._id,
            type
        );
        if (status === 'completed') activity.markCatalogEmptied(item._id);
    }

    // Migrate an older parked favorite list before replacing its state.
    // A durable receipt prevents replay after an explicit user removal.
    const pending = pendingRestoreService.getOrThrow(item._id);
    if (pending) {
        await databaseService.restoreXtreamFavoriteSnapshots(
            item._id,
            pending.favorites,
            pending.favoritesRestoreId
        );
    }

    const deferred = injector.get(recovery.XtreamDeferredCatalogRestoreService);
    if (pending && !pending.preservePlaybackPositions) {
        // An unfinished explicit archive keeps its authoritative state.
        await recovery.clearCatalogHistoryRecovery(databaseService, item._id);
        return;
    }
    let state: XtreamPendingRestoreState;
    let archivedHistory: XtreamBackupRecentlyViewedItem[];
    if (pending) {
        const legacy = await recovery.prepareLegacyCatalogHistoryRecovery(
            databaseService,
            deferred,
            item._id,
            pending
        );
        const catalogSnapshot =
            pending.catalogSnapshot ??
            (legacy
                ? {
                      key: legacy.key,
                      generation: legacy.generation,
                  }
                : undefined);
        state = {
            ...pending,
            recentlyViewed: [],
            hiddenCategories: (
                await recovery.readCatalogRecoveryVisibility(
                    databaseService,
                    item._id,
                    pending.hiddenCategories
                )
            ).hiddenCategories,
            ...(catalogSnapshot ? { catalogSnapshot } : {}),
        };
        const archive = deferred.getSnapshot(item._id);
        const ownsArchive =
            pending.catalogSnapshot?.key === archive.key &&
            pending.catalogSnapshot.generation === archive.generation;
        archivedHistory = ownsArchive ? archive.state.recentlyViewed : [];
    } else {
        const captured = await recovery.captureCatalogCacheRecoveryState(
            databaseService,
            deferred,
            item._id,
            types
        );
        state = captured.state;
        archivedHistory = captured.archivedHistory;
    }
    if (!pendingRestoreService.set(item._id, state))
        throw new Error(
            `Parking pending restore state for "${item._id}" failed.`
        );
    await recovery.beginCatalogHistoryRecovery(
        databaseService,
        item._id,
        XTREAM_CONTENT_TYPES,
        archivedHistory
    );
}
