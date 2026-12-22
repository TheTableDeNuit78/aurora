import { Injectable, Signal, computed, inject, signal } from '@angular/core';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access';
import {
    CrossPortalSimilarItem,
    CrossPortalSimilarService,
    trackCrossPortalSimilar,
} from '@iptvnator/services';
import {
    normalizeTitleKeys,
    XtreamVodInfo,
} from '@iptvnator/shared/interfaces';
import { injectShownRecommendations } from '../shown-recommendations.util';
import {
    SimilarCatalogItem,
    matchRecommendationsToCatalog,
} from '../tmdb-similar.util';

/**
 * What the saga row of the same sheet shows (S2-16): its catalog rows, its
 * cards' keys and the titles of this playlist's cards.
 */
export interface SimilarLeaveOut {
    readonly catalogIds: ReadonlySet<number>;
    readonly keys: ReadonlySet<string>;
    readonly titles: ReadonlySet<string>;
}

const NOTHING_LEFT_OUT: SimilarLeaveOut = {
    catalogIds: new Set(),
    keys: new Set(),
    titles: new Set(),
};

/**
 * The "Similar" rail on the VOD details page.
 *
 * Two sources feed it: TMDB recommendations matched against the catalog this
 * playlist already loaded, and — in Electron — the same recommendations
 * matched across every OTHER imported playlist. The second list is filtered
 * against the first so one film does not appear twice under different portals.
 * A film the saga row above already shows leaves both lists (S2-16: TMDB
 * recommends a saga's own films, seen twice on 23 Nov 2026 in the exe).
 *
 * Component-provided: the cross-portal lookup is per-movie and its result must
 * die with the page rather than leak into the next film.
 */
@Injectable()
export class VodDetailsSimilarService {
    private readonly xtreamStore = inject(XtreamStore);
    private readonly crossPortalSimilar = inject(CrossPortalSimilarService);

    private vodInfo: Signal<XtreamVodInfo | null> = signal(null);
    private routeContentId: Signal<number> = signal(NaN);
    private leaveOut: Signal<SimilarLeaveOut> = signal(NOTHING_LEFT_OUT);

    bind(bindings: {
        vodInfo: Signal<XtreamVodInfo | null>;
        routeContentId: Signal<number>;
        leaveOut?: Signal<SimilarLeaveOut>;
    }): void {
        this.vodInfo = bindings.vodInfo;
        this.routeContentId = bindings.routeContentId;
        if (bindings.leaveOut) this.leaveOut = bindings.leaveOut;
    }

    /**
     * The catalog only when it belongs to the playlist on screen — otherwise
     * a rail would match against another portal's streams.
     */
    private readonly scopedVodStreams = computed(() => {
        const playlistId = this.xtreamStore.currentPlaylist()?.id;
        return playlistId &&
            this.xtreamStore.vodStreamsPlaylistId() === playlistId
            ? this.xtreamStore.vodStreams()
            : [];
    });

    /** Without the films hidden by hand (3R-SIMILAIRES-TITRE-MASQUE-F3). */
    private readonly recommendations = injectShownRecommendations(
        'vod',
        () => this.vodInfo()?.tmdb_recommendations
    );

    /** TMDB recommendations matched against the loaded VOD catalog. */
    readonly similarItems = computed<SimilarCatalogItem[]>(() => {
        const recommendations = this.recommendations();
        if (!recommendations.length) {
            return [];
        }

        return matchRecommendationsToCatalog(
            recommendations,
            this.scopedVodStreams(),
            {
                excludeId: this.routeContentId(),
                excludeIds: this.leaveOut().catalogIds,
            }
        );
    });

    /** Recommendations found in the user's OTHER portals (Electron only). */
    private readonly crossPortalItems = trackCrossPortalSimilar(
        this.crossPortalSimilar,
        () => ({
            recommendations: this.recommendations(),
            type: 'movie',
            excludePlaylistId: this.xtreamStore.currentPlaylist()?.id,
        })
    );

    readonly similarInPortals = computed<CrossPortalSimilarItem[]>(() => {
        const leaveOut = this.leaveOut();
        // The saga's cards of this playlist count as this rail's own: one
        // card per title on the whole sheet.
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
