import { effect, untracked } from '@angular/core';
import { contentLanguageRevision } from '@iptvnator/services';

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
}
