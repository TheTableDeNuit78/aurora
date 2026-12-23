import { computed, inject, type Signal } from '@angular/core';
import { Store } from '@ngrx/store';
import { selectAllPlaylistsMeta } from '@iptvnator/m3u-state';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access';
import {
    CrossPortalSimilarItem,
    CrossPortalSimilarService,
    trackCrossPortalSimilar,
} from '@iptvnator/services';
import type { TmdbRecommendation } from '@iptvnator/shared/interfaces';

/**
 * A sheet's titles found in the user's OTHER Xtream accounts
 * (`trackCrossPortalSimilar`, the open account left out) — asked only when
 * there is another one. With a single account every title was searched in the
 * whole library, five at a time, and every answer thrown away, while the
 * database answered nothing else (5-FICHES-AUTRES-COMPTES-POUR-RIEN-F4).
 *
 * An account added while the sheet is open is searched at once. The open
 * account missing from the list means the list is not read yet: asked, as
 * nobody can tell. Call from an injection context.
 */
export function trackOtherAccountsSimilar(
    type: 'movie' | 'series',
    recommendations: () => readonly TmdbRecommendation[]
): Signal<CrossPortalSimilarItem[]> {
    const store = inject(XtreamStore);
    const accounts = inject(Store).selectSignal(selectAllPlaylistsMeta);
    // A yes or a no: an account's new date or name asks nothing again.
    const mayBeElsewhere = computed(() => {
        const openId = store.currentPlaylist()?.id;
        const listed = accounts();
        return (
            !listed.some(({ _id }) => _id === openId) ||
            listed.some(
                ({ _id, serverUrl, macAddress }) =>
                    _id !== openId && !!serverUrl && !macAddress
            )
        );
    });
    return trackCrossPortalSimilar(inject(CrossPortalSimilarService), () => ({
        recommendations: mayBeElsewhere() ? recommendations() : null,
        type,
        excludePlaylistId: store.currentPlaylist()?.id,
    }));
}
