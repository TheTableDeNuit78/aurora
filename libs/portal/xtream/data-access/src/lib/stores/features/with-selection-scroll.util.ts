import type { Signal } from '@angular/core';
import {
    CatalogScrollState,
    matchesCurrentSelection,
    MAX_SAVED_CATALOG_SCROLLS,
    SelectionState,
} from './with-selection.models';
import { mergeOn } from './with-selection-content.util';
import {
    hiddenMutedIds,
    type ShownListStore,
} from './with-muted-titles.feature';
import {
    hideWatchedOn,
    type WatchedListStore,
} from './with-watched-titles.feature';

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
    > &
        ShownListStore &
        WatchedListStore
): CatalogSelectionIdentity {
    const contentType = store.selectedContentType();
    const liveSortMode = store.liveSortMode();
    return {
        contentType,
        categoryId: store.selectedCategoryId(),
        searchTerm: store.categorySearchTerm(),
        sortMode: store.contentSortMode(),
        watchStateFilter: store.watchStateFilter(),
        mergeDuplicates: mergeOn(contentType, store.mergeDuplicates()),
        // Muted films hidden (C72 A): another list, named only when it is.
        ...(hiddenMutedIds(store) ? { hideMuted: true as const } : {}),
        // Finished titles hidden (C109 1): by the switch, not by the titles —
        // the film just finished must not lose the spot it was opened from.
        ...(hideWatchedOn(store) ? { hideWatched: true as const } : {}),
        // Direct sorted by name (C64 A): another order of the same rows.
        ...(contentType === 'live' && liveSortMode !== 'server'
            ? { liveSortMode }
            : {}),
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
