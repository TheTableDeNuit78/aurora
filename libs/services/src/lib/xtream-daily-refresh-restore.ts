import type { Injector } from '@angular/core';
import {
    normalizeXtreamContentTypes,
    type PlaylistMeta,
    type XtreamBackupHiddenCategory,
    type XtreamCatalogUpdateOutcome,
    type XtreamCatalogUpdateTypeOutcome,
    type XtreamContentType,
} from '@iptvnator/shared/interfaces';
import type { DatabaseService } from './database-electron.service';
import { resolveAvailableCatalogs } from './xtream-catalog-availability';
import {
    beginCatalogHistoryRecovery,
    completeCatalogHistoryRecovery,
    readCatalogHistoryRecovery,
    readCatalogRecoveryVisibility,
} from './xtream-catalog-history-recovery';
import {
    XtreamDeferredCatalogRestoreService,
    type DeferredCatalogSnapshot,
} from './xtream-deferred-catalog-restore.service';

/**
 * C219 b (Hugo, 30 Nov 2026 at 00:43): the update in place applies, itself,
 * what waits for the provider — a backup's history or hidden categories whose
 * items it had not sent, and the history of a title an earlier update removed
 * (R5-historique) —, without emptying anything or asking. The re-import did it
 * (its journal, its replay, then the waiting record consumed); the update in
 * place now runs the same steps around its difference. Loaded only by a
 * dynamic import: restoration work stays off the startup path.
 */
export interface XtreamWaitingRestore {
    readonly deferred: XtreamDeferredCatalogRestoreService;
    /** Null when the waiting record cannot be read: it is never touched then. */
    readonly snapshot: DeferredCatalogSnapshot | null;
    /** The categories that owned their visibility before the update. */
    readonly owned: ReadonlySet<string>;
}

type Database = Pick<
    DatabaseService,
    | 'getAllXtreamCategories'
    | 'getRecentItemsOrThrow'
    | 'getXtreamImportStatus'
    | 'hasXtreamContent'
    | 'readAppState'
    | 'restoreXtreamUserData'
    | 'setAppState'
    | 'updateCategoryVisibility'
>;
type Downloaded = Extract<XtreamCatalogUpdateTypeOutcome, { downloaded: true }>;

const CATEGORY_TYPES = ['live', 'movies', 'series'] as const;
const categoryKey = (
    row: Pick<XtreamBackupHiddenCategory, 'categoryType' | 'xtreamId'>
) => `${row.categoryType}:${row.xtreamId}`;
const contentTypeOf = (
    categoryType: (typeof CATEGORY_TYPES)[number]
): XtreamContentType => (categoryType === 'movies' ? 'movie' : categoryType);

/**
 * Read before the update: what waits, and — when categories wait — which
 * categories already own their visibility (a completed catalog's, or an
 * explicit choice), which a waiting copy never overrides, as the re-import's
 * capture does not.
 */
export async function readXtreamWaitingRestore(
    db: Database,
    injector: Injector,
    playlistId: string
): Promise<XtreamWaitingRestore> {
    const deferred = injector.get(XtreamDeferredCatalogRestoreService);
    let snapshot: DeferredCatalogSnapshot | null = null;
    try {
        snapshot = deferred.getSnapshot(playlistId);
    } catch {
        // Unreadable: the update in place leaves it to the re-import.
    }
    const owned = new Set<string>();
    if (snapshot?.state.hiddenCategories.length)
        for (const row of (await readCatalogRecoveryVisibility(db, playlistId))
            .currentCategories)
            owned.add(categoryKey(row));
    return { deferred, snapshot, owned };
}

/**
 * After an update that was done: the history kept by the worker and the
 * waiting copies whose items came back are applied, what stays missing is
 * parked again, and the native journal ends. True when something was
 * applied, so the open lists read again.
 */
export async function applyXtreamWaitingRestore(
    db: Database,
    playlist: Pick<PlaylistMeta, '_id' | 'xtreamContentTypes'>,
    outcome: XtreamCatalogUpdateOutcome,
    waiting: XtreamWaitingRestore
): Promise<boolean> {
    const { deferred, snapshot } = waiting;
    if (!snapshot) return false;
    const id = playlist._id;
    const types = outcome.types.filter(
        (type): type is Downloaded => type.downloaded
    );
    const kept = types.some((type) => (type.historyKept ?? 0) > 0);
    const added = types.some((type) => type.added > 0);
    const categoriesAdded = types.some((type) => type.categoriesAdded > 0);
    const { recentlyViewed, hiddenCategories } = snapshot.state;
    // C184: a delete stopped midway kept the history of the titles it took in
    // the native journal; titles that came back replay it now, not only at the
    // next update that removes something.
    const waitingJournal =
        added &&
        ((await readCatalogHistoryRecovery(db, id))?.recentlyViewed.length ??
            0) > 0;
    // Nothing came back and nothing was removed with its history: no work.
    if (
        !kept &&
        !waitingJournal &&
        !(added && recentlyViewed.length > 0) &&
        !(categoriesAdded && hiddenCategories.length > 0)
    )
        return false;

    const available = await resolveAvailableCatalogs(
        db,
        id,
        normalizeXtreamContentTypes(playlist.xtreamContentTypes)
    );
    const history = recentlyViewed.filter((row) =>
        available.includes(row.contentType)
    );
    const replay = kept || waitingJournal || (added && history.length > 0);
    if (replay) {
        // The worker merges these copies under the live history and the
        // journal it kept (setAppState → beginHistoryRecovery): a newer watch
        // wins, a title removed from the history stays removed. Then it
        // replays: additive, never the account's whole history replaced.
        await beginCatalogHistoryRecovery(
            db,
            id,
            types.map((type) => type.type),
            history
        );
        const replayed = await db.restoreXtreamUserData(id, [], []);
        if (replayed?.success !== true)
            throw new Error('Waiting history was not replayed.');
    }
    const hidden =
        categoriesAdded && hiddenCategories.length > 0
            ? await hideWaitingCategories(
                  db,
                  id,
                  hiddenCategories,
                  available,
                  waiting.owned
              )
            : 0;
    if (replay)
        // Parks what is still missing, consumes what is back, ends the journal.
        await completeCatalogHistoryRecovery(
            db,
            deferred,
            id,
            snapshot,
            available
        );
    else if (categoriesAdded && hiddenCategories.length > 0)
        deferred.complete(
            id,
            snapshot,
            available,
            undefined,
            (await readCatalogRecoveryVisibility(db, id)).currentCategories
        );
    return replay || hidden > 0;
}

/**
 * The waiting hidden categories the update brought back, hidden as a backup
 * restore hides them (playlist-backup.service, xtream-deferred-restore): not
 * an explicit choice, which only the category dialog records. A completed
 * catalog then owns them, so the waiting copies are consumed.
 */
async function hideWaitingCategories(
    db: Database,
    playlistId: string,
    waiting: readonly XtreamBackupHiddenCategory[],
    available: readonly XtreamContentType[],
    owned: ReadonlySet<string>
): Promise<number> {
    let hidden = 0;
    for (const categoryType of CATEGORY_TYPES) {
        if (!available.includes(contentTypeOf(categoryType))) continue;
        const wanted = new Set(
            waiting
                .filter(
                    (row) =>
                        row.categoryType === categoryType &&
                        !owned.has(categoryKey(row))
                )
                .map((row) => row.xtreamId)
        );
        if (wanted.size === 0) continue;
        const ids = (await db.getAllXtreamCategories(playlistId, categoryType))
            .filter((row) => wanted.has(row.xtream_id) && !row.hidden)
            .map((row) => row.id);
        if (ids.length === 0) continue;
        if (!(await db.updateCategoryVisibility(ids, true)))
            throw new Error('Waiting hidden categories were not applied.');
        hidden += ids.length;
    }
    return hidden;
}
