import { Injectable, Signal, computed, inject, signal } from '@angular/core';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access';
import {
    CrossPortalSimilarItem,
    CrossPortalSimilarService,
    trackCrossPortalSimilar,
} from '@iptvnator/services';
import { normalizeTitleKeys } from '@iptvnator/shared/interfaces';
import { injectShownRecommendations } from '../shown-recommendations.util';
import {
    SimilarCatalogItem,
    matchRecommendationsToCatalog,
} from '../tmdb-similar.util';
import type { SimilarLeaveOut } from '../vod-details/vod-details-similar.service';
import type { XtreamSerieDetailsView } from './serial-details-playback.service';

const NOTHING_LEFT_OUT: SimilarLeaveOut = {
    catalogIds: new Set(),
    keys: new Set(),
    titles: new Set(),
};

/**
 * The "Similar" rail on the series details page — the series counterpart of
 * {@link VodDetailsSimilarService}, with the same two sources: TMDB
 * recommendations matched against this playlist's loaded catalog, and — in
 * Electron — the same recommendations matched across every OTHER imported
 * playlist, filtered against the first list so one show cannot appear twice.
 * A show the « Du même créateur » row above already shows leaves both lists
 * (3B-SAGA-SERIES), as the film's saga does on « Similaires » (S2-16).
 *
 * Component-provided: the cross-portal lookup is per-series and must die with
 * the page rather than leak into the next show.
 */
@Injectable()
export class SerialDetailsSimilarService {
    private readonly xtreamStore = inject(XtreamStore);
    private readonly crossPortalSimilar = inject(CrossPortalSimilarService);

    private selectedItem: Signal<XtreamSerieDetailsView | null> = signal(null);
    private leaveOut: Signal<SimilarLeaveOut> = signal(NOTHING_LEFT_OUT);

    bind(bindings: {
        selectedItem: Signal<XtreamSerieDetailsView | null>;
        leaveOut?: Signal<SimilarLeaveOut>;
    }): void {
        this.selectedItem = bindings.selectedItem;
        if (bindings.leaveOut) this.leaveOut = bindings.leaveOut;
    }

    /** Without the shows hidden by hand (3R-SIMILAIRES-TITRE-MASQUE-F3). */
    private readonly recommendations = injectShownRecommendations(
        'series',
        () => this.selectedItem()?.info?.tmdb_recommendations
    );

    readonly similarItems = computed<SimilarCatalogItem[]>(() => {
        const item = this.selectedItem();
        const recommendations = this.recommendations();
        if (!recommendations.length) {
            return [];
        }
        return matchRecommendationsToCatalog(
            recommendations,
            this.xtreamStore.serialStreams(),
            {
                excludeId: Number(item?.series_id),
                excludeIds: this.leaveOut().catalogIds,
            }
        );
    });

    /** Recommendations found in the user's OTHER portals (Electron only) */
    private readonly crossPortalItems = trackCrossPortalSimilar(
        this.crossPortalSimilar,
        () => ({
            recommendations: this.recommendations(),
            type: 'series',
            excludePlaylistId: this.xtreamStore.currentPlaylist()?.id,
        })
    );

    readonly similarInPortals = computed<CrossPortalSimilarItem[]>(() => {
        const leaveOut = this.leaveOut();
        // The creator row's shows of this playlist count as this rail's own:
        // one card per title on the whole sheet.
        const localTitles = new Set([
            ...leaveOut.titles,
            ...this.similarItems().map(
                (item) => normalizeTitleKeys(item.title).exact
            ),
        ]);
        // Deduplicated on read: one card per catalog row.
        return this.crossPortalSimilar
            .visible(this.crossPortalItems())
            .filter(
                (item) =>
                    !leaveOut.keys.has(
                        `x${item.match.playlistId}-${item.match.xtreamId}`
                    ) && !localTitles.has(normalizeTitleKeys(item.title).exact)
            );
    });
}
