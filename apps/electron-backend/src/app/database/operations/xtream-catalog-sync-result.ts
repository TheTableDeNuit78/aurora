import type {
    XtreamCatalogSyncResult,
    XtreamCatalogSyncSkip,
} from '@iptvnator/shared/interfaces';

/**
 * The daily update's result with nothing written; `skipped` says which guard
 * said no. Taken out of `xtream-catalog-sync.ts` for its length
 * (3B-COMPTE-NEUF-PREPARE), which still exports it.
 */
export function emptyResult(
    skipped?: XtreamCatalogSyncSkip
): XtreamCatalogSyncResult {
    return {
        success: true,
        applied: skipped === undefined,
        ...(skipped ? { skipped } : {}),
        added: 0,
        updated: 0,
        removed: 0,
        categoriesAdded: 0,
        categoriesRenamed: 0,
        categoriesRemoved: 0,
    };
}
