import { Injectable, InjectionToken, inject } from '@angular/core';
import type { PortalAddedItem } from '@iptvnator/shared/interfaces';
import { dashboardHeroItemKey } from './dashboard-hero-slides.utils';
import { dashboardPosterUrl } from './dashboard-image-quality';

/** Where the titles the showcase showed are kept for the next launch. */
export const DASHBOARD_HERO_SHOWN_STORAGE_KEY = 'aurora.dashboard-hero.shown';

/** The launch's lot: one number per app start (overridable in tests). */
export const DASHBOARD_HERO_DRAW_SEED = new InjectionToken<number>(
    'DASHBOARD_HERO_DRAW_SEED',
    {
        providedIn: 'root',
        factory: () =>
            (Date.now() ^ Math.floor(Math.random() * 0x1_0000_0000)) >>> 0,
    }
);

/** A title's lot for the launch: a 32-bit hash of its key and the seed. */
function lotOf(key: string, seed: number): number {
    let hash = (seed ^ 0x811c9dc5) >>> 0;
    for (let index = 0; index < key.length; index++) {
        hash = Math.imul(hash ^ key.charCodeAt(index), 0x01000193);
    }
    // Mixed again so two neighbouring keys (« 101 », « 102 ») part ways.
    hash ^= hash >>> 16;
    hash = Math.imul(hash, 0x85ebca6b);
    hash ^= hash >>> 13;
    return hash >>> 0;
}

export interface DashboardHeroDrawState {
    readonly seed: number;
    /** Shown during this launch: they keep their place while listed. */
    readonly drawn: ReadonlySet<string>;
    /** Shown by the launch before: they come last. */
    readonly lastLaunch: ReadonlySet<string>;
}

/**
 * The newest films and series with an image, in the launch's draw order:
 * first the titles already shown this launch (a reload of the additions
 * never swaps a slide from under the user), then the others by their lot,
 * and last the ones the launch before showed, so each launch shows others.
 */
export function orderDashboardHeroDraw(
    items: readonly PortalAddedItem[],
    state: DashboardHeroDrawState
): PortalAddedItem[] {
    return (
        items
            // The old showcase drew only titles it could picture.
            .filter(
                (item) =>
                    (item.type === 'movie' || item.type === 'series') &&
                    Boolean(
                        dashboardPosterUrl(item.poster_url) ||
                        dashboardPosterUrl(item.backdrop_url)
                    )
            )
            .map((item) => {
                const key = dashboardHeroItemKey(item);
                const rank = state.drawn.has(key)
                    ? 0
                    : state.lastLaunch.has(key)
                      ? 2
                      : 1;
                return { item, rank, lot: lotOf(key, state.seed) };
            })
            .sort(
                (left, right) => left.rank - right.rank || left.lot - right.lot
            )
            .map(({ item }) => item)
    );
}

/**
 * The showcase's draw, as the old Aurora's: its titles are drawn among the
 * newest additions with a poster, once per launch, stay put for the launch,
 * and the next launch draws others. Root-provided: it lives as long as the
 * app, which is the launch.
 */
@Injectable({ providedIn: 'root' })
export class DashboardHeroDraw {
    private readonly seed = inject(DASHBOARD_HERO_DRAW_SEED);
    private readonly drawn = new Set<string>();
    private readonly lastLaunch = readShownKeys();
    private written = '';

    order(items: readonly PortalAddedItem[]): PortalAddedItem[] {
        return orderDashboardHeroDraw(items, {
            seed: this.seed,
            drawn: this.drawn,
            lastLaunch: this.lastLaunch,
        });
    }

    /** The titles on the showcase now: kept for this launch and the next. */
    remember(keys: readonly string[]): void {
        keys.forEach((key) => this.drawn.add(key));
        const value = JSON.stringify([...this.drawn]);
        if (value === this.written) {
            return;
        }
        this.written = value;
        try {
            localStorage.setItem(DASHBOARD_HERO_SHOWN_STORAGE_KEY, value);
        } catch {
            // No storage: the next launch draws without memory.
        }
    }
}

function readShownKeys(): ReadonlySet<string> {
    try {
        const stored: unknown = JSON.parse(
            localStorage.getItem(DASHBOARD_HERO_SHOWN_STORAGE_KEY) ?? '[]'
        );
        return new Set(
            Array.isArray(stored)
                ? stored.filter((key): key is string => typeof key === 'string')
                : []
        );
    } catch {
        return new Set();
    }
}
