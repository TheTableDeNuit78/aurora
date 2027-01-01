import {
    nearestTitles,
    nearTitleRounds,
    type NearTitleScore,
} from '@iptvnator/shared/interfaces';
import {
    foldList,
    SearchTurn,
    titleOf,
    type TitledRow,
} from './pwa-title-search';

/** The typos of a few thousand titles take a while: a touch goes in between. */
const SCORED_AT_ONCE = 1_000;
/** Titles merely looked at: whether a turn is over is read this often. */
const READ_AT_ONCE = 1_000;

/** The list of a type, as this device holds it. */
export interface NearTitleList<T extends TitledRow> {
    readonly rows: readonly T[];
    /** Those of some rows this device lists (« Show French content only »). */
    readonly listed: (rows: T[]) => Promise<T[]>;
}

/**
 * Idea 115 without the PC's title index (the phone, the web): the rows of the
 * lists in memory whose title is nearest to a term nothing holds as typed,
 * each marked `nearMatch`. It reads the titles as the search folded them.
 */
export async function findNearTitles<T extends TitledRow>(
    lists: readonly NearTitleList<T>[],
    searchTerm: string,
    turn = new SearchTurn()
): Promise<(T & { nearMatch: true })[]> {
    for (const { mayBe, scoreOf } of nearTitleRounds(searchTerm)) {
        const scores = new Map<T, NearTitleScore | null>();
        for (const { rows, listed } of lists) {
            const folded = await foldList(rows);
            const some: T[] = [];
            for (let at = 0; at < rows.length; at += 1) {
                if (at % READ_AT_ONCE === 0 && turn.isOver()) await turn.next();
                if (mayBe(folded[at])) some.push(rows[at]);
            }
            // Before their typos are counted: a title this device leaves out
            // is not the nearest of those it shows.
            const held = await listed(some);
            for (let from = 0; from < held.length; from += SCORED_AT_ONCE) {
                await turn.next();
                for (const row of held.slice(from, from + SCORED_AT_ONCE)) {
                    scores.set(row, scoreOf(titleOf(row)));
                }
            }
        }
        const near = nearestTitles([...scores.keys()], (row) =>
            scores.get(row)
        );
        if (near.length > 0) {
            return near.map((row) => ({ ...row, nearMatch: true as const }));
        }
    }
    return [];
}
