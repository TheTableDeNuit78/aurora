import { computed } from '@angular/core';
import { PortalCatalogFacade } from '@iptvnator/portal/shared/util';
import { createCatalogWatchFilter } from './catalog-watch-filter';

/** Translation keys keep the catalog count reactive to language changes. */
export function createCatalogItemSubtitle<C, I, S>(
    catalog: PortalCatalogFacade<C, I, S>,
    watchFilter: ReturnType<typeof createCatalogWatchFilter>
) {
    return computed(() => {
        const platforms = catalog.platforms;
        if (platforms?.failed())
            return { key: 'WORKSPACE.PLATFORMS.ERROR_TITLE', params: {} };
        if (platforms?.searching())
            return { key: 'WORKSPACE.PLATFORMS.SEARCHING', params: {} };
        if (catalog.contentError?.())
            return { key: 'PORTALS.CATALOG_LOAD_ERROR.TITLE', params: {} };
        if (watchFilter.blocked())
            return {
                key: watchFilter.error()
                    ? 'WORKSPACE.REFINE_WATCH_ERROR_TITLE'
                    : 'WORKSPACE.REFINE_WATCH_LOADING',
                params: {},
            };
        if (catalog.isPaginatedContentLoading())
            return { key: 'WORKSPACE.SHELL.XTREAM_IMPORT_LOADING', params: {} };
        const count = catalog.categoryItemCount();
        // A platform's list still growing (idea 65): never its last count.
        if (platforms?.more())
            return {
                key: 'WORKSPACE.CONTEXT.ITEM_COUNT_MORE',
                params: { count },
            };
        return {
            key:
                count === 1
                    ? 'WORKSPACE.CONTEXT.ITEM_COUNT_ONE'
                    : 'WORKSPACE.CONTEXT.ITEM_COUNT_OTHER',
            params: { count },
        };
    });
}
