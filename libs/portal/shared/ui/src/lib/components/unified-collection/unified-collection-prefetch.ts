import type {
    PortalSheetPrefetch,
    UnifiedCollectionItem,
} from '@iptvnator/portal/shared/util';
import { isCatalogUnavailable } from '@iptvnator/shared/interfaces';

/**
 * C145 d2 (Hugo, 25 Nov 2026 at 21:00: « C145 fait le meilleur possible
 * ect »): the sheet of a saved Xtream film or series card the pointer rests
 * on (`urgent` once pressed), asked ahead with its own account. A channel, a
 * Stalker or M3U row, a title gone from the catalog and a catalog whose
 * loading is switched off ask nothing: no request the click would not make.
 */
export function prefetchCollectionSheet(
    prefetch: PortalSheetPrefetch | null,
    item: UnifiedCollectionItem,
    urgent: boolean
): void {
    if (!prefetch || item.sourceType !== 'xtream') return;
    if (item.catalogDisabled || isCatalogUnavailable(item)) return;
    const kind =
        item.contentType === 'movie'
            ? 'vod'
            : item.contentType === 'series'
              ? 'series'
              : null;
    if (!kind || item.xtreamId == null) return;
    prefetch.prefetch(
        {
            kind,
            id: item.xtreamId,
            categoryId: item.categoryId,
            playlistId: item.playlistId,
        },
        urgent
    );
}
