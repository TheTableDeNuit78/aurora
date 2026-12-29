import { DestroyRef, effect, inject, untracked } from '@angular/core';
import { contentLanguageRevision } from '@iptvnator/services';

/**
 * Said on `window` by the Xtream update's service once an account's catalog
 * changed — `XTREAM_CATALOG_CHANGED_EVENT` of
 * `@iptvnator/services/xtream-daily-refresh`, kept equal by the spec. Written
 * here rather than imported: that service stays off the dashboard's chunk
 * (R-octets-initiaux).
 */
export const XTREAM_CATALOG_CHANGED_EVENT = 'aurora-xtream-catalog-changed';

/** What the newest-titles reload reads from the dashboard. */
export interface DashboardRecentlyAddedHost {
    readonly xtreamPlaylistCount: () => number;
    readonly data: {
        readonly globalFavoritesLoaded: () => boolean;
        reloadXtreamRecentlyAddedItems(limit: number): Promise<void>;
    };
}

/**
 * Loads the newest Xtream titles — the "Nouveaux" rails and the showcase —
 * and loads them again when the Xtream playlist count changes (a newly added
 * provider populates the rail without a manual dashboard reload) or when
 * "Show French content only" changes (they were read under the other value;
 * Hugo, 17 Nov 2026 at 20:30: « totu les trucs etrangers se cache direct
 * pareil dans la vitrine »). The cards on screen stay until the new ones
 * come. The Xtream recently-added query can be the slowest dashboard worker
 * request on startup, so the favorites claim the worker first.
 *
 * 3R-NOUVEAUTES-NOTIF (Hugo, 1 Dec 2026 at 01:25: « recharge l'ecran ou
 * asns voir visuel de changement »): and again each time an account's
 * catalog changed while the dashboard is open — the automatic update says it
 * once nothing plays, « Actualiser » at once —, so its new films and series
 * come at the head of the rails without a loading screen, the toast's « Voir »
 * included. Closed, the dashboard reads them when it opens.
 *
 * The reload runs untracked: it reads its own "loaded" flag before its
 * first await, and tracking that flag ran every first load twice (the
 * effect woke again when the first answer set it). Call from an injection
 * context.
 */
export function connectDashboardRecentlyAdded(
    host: DashboardRecentlyAddedHost,
    limit: number
): void {
    effect(() => {
        if (
            host.xtreamPlaylistCount() === 0 ||
            !host.data.globalFavoritesLoaded()
        ) {
            return;
        }
        contentLanguageRevision();
        untracked(() => void host.data.reloadXtreamRecentlyAddedItems(limit));
    });

    const catalogChanged = (): void => {
        // Not loaded yet: its first load reads the catalog as it is now.
        if (
            host.xtreamPlaylistCount() === 0 ||
            !host.data.globalFavoritesLoaded()
        ) {
            return;
        }
        void host.data.reloadXtreamRecentlyAddedItems(limit);
    };
    window.addEventListener(XTREAM_CATALOG_CHANGED_EVENT, catalogChanged);
    inject(DestroyRef).onDestroy(() =>
        window.removeEventListener(XTREAM_CATALOG_CHANGED_EVENT, catalogChanged)
    );
}
