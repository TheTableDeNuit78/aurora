import { signal } from '@angular/core';
import {
    CatalogScrollState,
    initialSelectionState,
    MAX_SAVED_CATALOG_SCROLLS,
    SelectionState,
} from './with-selection.models';
import {
    catalogSelectionIdentity,
    rememberCatalogScroll,
} from './with-selection-scroll.util';

const snapshot = (categoryId: number, scrollTop = 0): CatalogScrollState => ({
    contentType: 'vod',
    categoryId,
    searchTerm: '',
    sortMode: 'date-desc',
    watchStateFilter: null,
    mergeDuplicates: false,
    visibleCount: 50,
    scrollTop,
});

function storeOf(patch: Partial<SelectionState>) {
    const state = { ...initialSelectionState, ...patch };
    return {
        selectedContentType: signal(state.selectedContentType),
        selectedCategoryId: signal(state.selectedCategoryId),
        categorySearchTerm: signal(state.categorySearchTerm),
        contentSortMode: signal(state.contentSortMode),
        watchStateFilter: signal(state.watchStateFilter),
        mergeDuplicates: signal(state.mergeDuplicates),
        liveSortMode: signal(state.liveSortMode),
        platformFilter: signal(state.platformFilter),
    };
}

describe('rememberCatalogScroll', () => {
    it('replaces the same list, keeps the others, and drops the oldest past the bound', () => {
        const saved = [snapshot(1, 10), snapshot(2, 20)];
        expect(rememberCatalogScroll(saved, snapshot(1, 99))).toEqual([
            snapshot(2, 20),
            snapshot(1, 99),
        ]);

        // A platform's list has its own place (idea 65).
        const netflix = { ...snapshot(1, 5), platform: 'netflix' };
        expect(rememberCatalogScroll(saved, netflix)).toEqual([
            ...saved,
            netflix,
        ]);

        const full = Array.from({ length: MAX_SAVED_CATALOG_SCROLLS }, (_, i) =>
            snapshot(i)
        );
        const next = rememberCatalogScroll(full, snapshot(100));
        expect(next).toHaveLength(MAX_SAVED_CATALOG_SCROLLS);
        expect(next[0].categoryId).toBe(1);
        expect(next.at(-1)?.categoryId).toBe(100);
    });
});

describe('catalogSelectionIdentity', () => {
    it('reads the list shown, « Sans doublons » on Films and Series only', () => {
        const merge = { vod: true, series: false };
        expect(
            catalogSelectionIdentity(
                storeOf({
                    selectedCategoryId: 7,
                    categorySearchTerm: 'dune',
                    contentSortMode: 'name-asc',
                    watchStateFilter: 'unwatched',
                    mergeDuplicates: merge,
                })
            )
        ).toEqual({
            contentType: 'vod',
            categoryId: 7,
            searchTerm: 'dune',
            sortMode: 'name-asc',
            watchStateFilter: 'unwatched',
            mergeDuplicates: true,
        });
        expect(
            catalogSelectionIdentity(
                storeOf({
                    selectedContentType: 'series',
                    mergeDuplicates: merge,
                })
            ).mergeDuplicates
        ).toBe(false);
        expect(
            catalogSelectionIdentity(
                storeOf({ selectedContentType: 'live', mergeDuplicates: merge })
            ).mergeDuplicates
        ).toBe(false);
    });

    it('names the platform chosen, and nothing without one (idea 65)', () => {
        const platformFilter = { key: 'netflix', ranks: new Map() };
        expect(
            catalogSelectionIdentity(storeOf({ platformFilter })).platform
        ).toBe('netflix');
        expect(catalogSelectionIdentity(storeOf({}))).not.toHaveProperty(
            'platform'
        );
    });

    it('names Direct’s sort by name only, on Direct only (C64 A)', () => {
        expect(
            catalogSelectionIdentity(storeOf({ selectedContentType: 'live' }))
        ).not.toHaveProperty('liveSortMode');
        expect(
            catalogSelectionIdentity(
                storeOf({
                    selectedContentType: 'live',
                    liveSortMode: 'name-desc',
                })
            ).liveSortMode
        ).toBe('name-desc');
        expect(
            catalogSelectionIdentity(storeOf({ liveSortMode: 'name-desc' }))
        ).not.toHaveProperty('liveSortMode');
    });
});
