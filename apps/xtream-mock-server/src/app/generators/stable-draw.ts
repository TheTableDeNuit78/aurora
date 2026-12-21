import { faker } from '@faker-js/faker';

// C146 c (Hugo, 27 Nov 2026 at 02:12: « Fais ce que tu peux pour corriger ce
// genre de problème »): what the mock server draws must not depend on what it
// was asked before. Another test resetting a shared account gave the
// catalogue back with other ratings and dates, and a film's sheet with
// another `tmdb_id` — which the favourites' guard reads as another film.

/** Which number of an item is drawn: each use has its own. */
export const DRAW = {
    vodRating: 1,
    vodAdded: 2,
    liveAdded: 3,
    liveRating: 4,
    seriesRating: 5,
    episodeRating: 6,
    episodeAdded: 7,
} as const;

/**
 * A number in [0, 1) that one item always gets for one use, without taking
 * a draw from faker (the catalogue's own sequence stays as it was).
 */
export function stableUnit(id: number, use: number): number {
    let h =
        (Math.imul(id | 0, 0x9e3779b1) ^
            Math.imul((use | 0) + 1, 0x85ebca77)) >>>
        0;
    h ^= h >>> 16;
    h = Math.imul(h, 0x7feb352d);
    h ^= h >>> 15;
    h = Math.imul(h, 0x846ca68b);
    h ^= h >>> 16;
    return (h >>> 0) / 0x1_0000_0000;
}

/**
 * Seeds faker for one item's detail, drawn on demand: the same scenario and
 * item always draw the same, whatever was asked before.
 */
export function seedForItem(scenarioSeed: number, itemId: number): void {
    faker.seed([scenarioSeed, itemId]);
}
