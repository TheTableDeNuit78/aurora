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

/**
 * 3R-NOUVEAUTES-ECRAN (C369 3 B, C371 1 A; Hugo, 5 Dec 2026 at 20:59: « je
 * valide ta maquette »): the titles an update added, for the « Nouveautés »
 * page that « Voir » opens — each once (a title the provider files in two
 * categories is one, and counts once), the provider's newest first, its
 * order kept between titles of the same date.
 */
export function newestAddedIds(
    values: readonly {
        readonly xtreamId: number;
        readonly added: string | null;
    }[]
): number[] {
    const newest = new Map<number, number>();
    for (const value of values) {
        const at = Number(value.added) || 0;
        const kept = newest.get(value.xtreamId);
        if (kept === undefined || kept < at) newest.set(value.xtreamId, at);
    }
    return [...newest]
        .sort((a, b) => b[1] - a[1])
        .map(([xtreamId]) => xtreamId);
}
