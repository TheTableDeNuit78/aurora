import { toDateTimestamp } from './dashboard-mappers';
import {
    DashboardTmdbLookupItem,
    buildDashboardTmdbAttempts,
    dashboardTmdbLookupKey,
} from './dashboard-tmdb-lookup.util';

const MAX_SEEDS = 3;

/** Where the titles taken out of « Reprendre » stay seeds, across launches. */
export const DASHBOARD_KEPT_SEEDS_STORAGE_KEY = 'aurora:dashboard-kept-seeds';

/**
 * A title taken out of « Reprendre », with when it was last watched, and its
 * account and id: a foreign title the listening heard in French stays a seed
 * (C142 a). A seed kept before 26 Nov 2026 has neither: hidden, as it was.
 */
export type DashboardKeptSeed = DashboardTmdbLookupItem & {
    readonly viewed_at?: unknown;
    readonly playlist_id?: string;
    readonly xtream_id?: string | number;
};

/**
 * The seeds among `items`, most recently watched first (a stable sort: the
 * history's own order among equal dates), one per TMDB lookup.
 */
export function mostRecentSeeds<T extends DashboardKeptSeed>(
    items: readonly T[]
): T[] {
    const seeds: T[] = [];
    const seen = new Set<string>();
    const byDate = [...items].sort(
        (a, b) => toDateTimestamp(b.viewed_at) - toDateTimestamp(a.viewed_at)
    );
    for (const item of byDate) {
        if (buildDashboardTmdbAttempts(item).length === 0) {
            continue;
        }
        const key = dashboardTmdbLookupKey(item);
        if (seen.has(key)) {
            continue;
        }
        seen.add(key);
        seeds.push(item);
        if (seeds.length === MAX_SEEDS) {
            break;
        }
    }
    return seeds;
}

/** What a kept seed needs for its lookup, and nothing of the row besides. */
export function toKeptSeed(item: DashboardKeptSeed): DashboardKeptSeed {
    return {
        title: item.title,
        type: item.type,
        source: item.source,
        tmdb_id: item.tmdb_id,
        release_year: item.release_year,
        original_title: item.original_title,
        stalker_item: item.stalker_item,
        viewed_at: item.viewed_at,
        playlist_id: item.playlist_id,
        xtream_id: item.xtream_id,
    };
}

export function readKeptSeeds(): DashboardKeptSeed[] {
    try {
        const stored: unknown = JSON.parse(
            localStorage.getItem(DASHBOARD_KEPT_SEEDS_STORAGE_KEY) ?? '[]'
        );
        return Array.isArray(stored)
            ? stored.filter(
                  (seed): seed is DashboardKeptSeed =>
                      typeof seed === 'object' &&
                      seed !== null &&
                      typeof (seed as DashboardKeptSeed).title === 'string' &&
                      typeof (seed as DashboardKeptSeed).type === 'string'
              )
            : [];
    } catch {
        return [];
    }
}

export function writeKeptSeeds(kept: readonly DashboardKeptSeed[]): void {
    try {
        localStorage.setItem(
            DASHBOARD_KEPT_SEEDS_STORAGE_KEY,
            JSON.stringify(kept)
        );
    } catch {
        // No storage: they stay seeds for this launch only.
    }
}
