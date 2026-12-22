import { computed, effect, untracked } from '@angular/core';
import type { DashboardRailCard } from './dashboard-rail.component';

/**
 * The accounts of the film posters the given rows show, sorted: a poster's
 * « VU » (4-8) reads its film's position, kept per account.
 */
export function dashboardFilmPosterAccounts(
    rows: readonly (readonly DashboardRailCard[])[]
): string[] {
    const accounts = new Set<string>();
    for (const cards of rows) {
        for (const card of cards) {
            const item = card.favorite?.item;
            if (item?.type === 'movie' && item.playlist_id) {
                accounts.add(item.playlist_id);
            }
        }
    }
    return [...accounts].sort();
}

function sameAccounts(a: readonly string[], b: readonly string[]): boolean {
    return a.length === b.length && a.every((id, index) => id === b[index]);
}

/** What the « VU » positions read from the dashboard. */
export interface DashboardSeenPositionsHost {
    readonly data: {
        readWatchedPositions(playlistIds: Iterable<string>): void;
    };
}

/**
 * 4-8 (Hugo's choice C121 3, the old Aurora's `.cardSeen`): the history's
 * load reads the positions of the accounts « Reprendre » names; this names
 * the accounts of the film posters on screen (Favoris, Nouveautés, TMDB),
 * so the service reads the others too — after that load, never in the gate
 * « Reprendre » and the showcase wait for. The effect wakes only when the
 * set of accounts changes, never on a card list recomputed with the same
 * ones (a star toggled, the language). Call from an injection context.
 */
export function connectDashboardSeenPositions(
    host: DashboardSeenPositionsHost,
    rows: () => readonly (readonly DashboardRailCard[])[]
): void {
    const accounts = computed(() => dashboardFilmPosterAccounts(rows()), {
        equal: sameAccounts,
    });
    effect(() => {
        const playlistIds = accounts();
        untracked(() => host.data.readWatchedPositions(playlistIds));
    });
}
