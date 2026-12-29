import type { Signal } from '@angular/core';
import {
    CatalogScrollState,
    matchesCurrentSelection,
    MAX_SAVED_CATALOG_SCROLLS,
    SelectionState,
} from './with-selection.models';
import { mergeOn } from './with-selection-content.util';

type SelectionSignals = {
    readonly [K in keyof SelectionState]: Signal<SelectionState[K]>;
};

/** The coordinates that tell one list from another. */
export type CatalogSelectionIdentity = Omit<
    CatalogScrollState,
    'visibleCount' | 'scrollTop'
>;

/**
 * The selection a scroll snapshot belongs to: only an exact match may
 * restore it. « Sans doublons » (C61 2 B) makes another list of rows, so it
 * is part of it, on the screens where it applies.
 */
export function catalogSelectionIdentity(
    store: Pick<
        SelectionSignals,
        | 'selectedContentType'
        | 'selectedCategoryId'
        | 'categorySearchTerm'
        | 'contentSortMode'
        | 'watchStateFilter'
        | 'mergeDuplicates'
        | 'liveSortMode'
        | 'platformFilter'
    >
): CatalogSelectionIdentity {
    const contentType = store.selectedContentType();
    const liveSortMode = store.liveSortMode();
    const platform = store.platformFilter()?.key;
    return {
        contentType,
        categoryId: store.selectedCategoryId(),
        searchTerm: store.categorySearchTerm(),
        sortMode: store.contentSortMode(),
        watchStateFilter: store.watchStateFilter(),
        mergeDuplicates: mergeOn(contentType, store.mergeDuplicates()),
        // Direct sorted by name (C64 A): another order of the same rows.
        ...(contentType === 'live' && liveSortMode !== 'server'
            ? { liveSortMode }
            : {}),
        ...(platform === undefined ? {} : { platform }),
    };
}

/**
 * The saved snapshots with `snapshot` last: re-saving the same list replaces
 * its entry, another list's stays, and the oldest falls out past the bound.
 */
export function rememberCatalogScroll(
    saved: readonly CatalogScrollState[],
    snapshot: CatalogScrollState
): CatalogScrollState[] {
    return [
        ...saved.filter((entry) => !matchesCurrentSelection(entry, snapshot)),
        snapshot,
    ].slice(-MAX_SAVED_CATALOG_SCROLLS);
}
