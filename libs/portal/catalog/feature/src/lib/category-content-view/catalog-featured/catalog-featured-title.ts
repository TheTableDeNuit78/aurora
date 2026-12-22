import { computed, type Signal } from '@angular/core';
import {
    pickCatalogFeatured,
    type CatalogFeaturedSourceItem,
} from './catalog-featured';

/**
 * Aurora's featured title above the grid ("Films — B"): Films and Series,
 * "All items" only, nothing searched or refined, and not over an empty
 * list or an error. `show` is true while the first page loads too, so its
 * box is there from the start and the grid never moves down; the title is
 * picked from the page already loaded, with no request of its own.
 */
export function createCatalogFeaturedTitle<
    T extends CatalogFeaturedSourceItem,
>(page: {
    contentType: Signal<string | null | undefined>;
    selectedCategoryTitle: Signal<string | null>;
    searchTerm: Signal<string>;
    watchFilter: { value: Signal<unknown> };
    hideWatched: { active: Signal<boolean> };
    contentError: Signal<boolean>;
    isPaginatedContentLoading: Signal<boolean>;
    paginatedContent: Signal<readonly T[] | null | undefined>;
}) {
    const show = computed(() => {
        const type = page.contentType();
        if (type !== 'vod' && type !== 'series') return false;
        if (page.selectedCategoryTitle() !== null) return false;
        if (page.searchTerm().trim()) return false;
        if (page.watchFilter.value() || page.hideWatched.active()) return false;
        if (page.contentError()) return false;
        return (
            page.isPaginatedContentLoading() ||
            (page.paginatedContent()?.length ?? 0) > 0
        );
    });
    const title = computed(() =>
        show() && !page.isPaginatedContentLoading()
            ? pickCatalogFeatured<T>(
                  page.paginatedContent() ?? [],
                  Math.floor(Date.now() / 1000)
              )
            : null
    );
    return { show, title };
}
