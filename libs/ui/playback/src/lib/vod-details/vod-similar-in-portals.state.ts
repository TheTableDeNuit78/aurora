import { type Signal, computed } from '@angular/core';
import {
    type CrossPortalSimilarItem,
    type CrossPortalSimilarService,
    trackCrossPortalSimilar,
} from '@iptvnator/services';
import type { NormalizedVodMeta } from '@iptvnator/shared/interfaces';

/**
 * TMDB recommendations found in the user's OTHER portals (batched DB
 * match, Electron only). Loaded async — the section appears when
 * resolved; staleness-guarded against item changes in flight, and read
 * again when "Show French content only" changes (trackCrossPortalSimilar).
 *
 * Registers the loading effect, so call it from a field initializer
 * (injection context).
 */
export function createVodSimilarInPortals(
    normalizedMeta: Signal<NormalizedVodMeta>,
    crossPortalSimilar: CrossPortalSimilarService
): Signal<CrossPortalSimilarItem[]> {
    const matched = trackCrossPortalSimilar(crossPortalSimilar, () => ({
        recommendations: normalizedMeta().tmdbRecommendations,
        type: 'movie',
    }));
    /** Deduplicated on read: one card per catalog row. */
    return computed(() => crossPortalSimilar.visible(matched()));
}
