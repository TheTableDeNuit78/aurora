import { inject } from '@angular/core';
import type { UnifiedCollectionItem } from '@iptvnator/portal/shared/util';
import type { CollectionPageRequest } from './collection-request';
import { UnifiedFavoritesDataService } from './unified-favorites-data.service';
import { UnifiedRecentDataService } from './unified-recent-data.service';

/** Reads the rows a page asks for. Must run in an injection context. */
export function injectCollectionRows(): (
    request: CollectionPageRequest
) => Promise<UnifiedCollectionItem[]> {
    const favorites = inject(UnifiedFavoritesDataService);
    const recent = inject(UnifiedRecentDataService);
    return ({ mode, scope, playlistId, portalType }) =>
        mode === 'favorites'
            ? favorites.getFavorites(scope, playlistId, portalType)
            : recent.getRecentItems(scope, playlistId, portalType);
}
