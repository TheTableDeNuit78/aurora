import { filmCopyOf } from './film-copy.util';

/**
 * Idea 118 (Hugo, 23 Dec 2026): a film the provider lists twice is one result
 * of the search. Its other copies are in the « Sources » of its sheet, read by
 * the same `filmCopyOf`: nothing leaves the results that the sheet does not
 * offer. One rule for the PC's database (`search-one-per-film.ts`) and the
 * phone app's lists (`pwa-one-per-film.ts`, 4.45).
 *
 * - The first of them in the results' order stays; the one he last played,
 *   or keeps in his favorites, goes before it: « Reprendre » is on its sheet.
 * - One stream filed in two categories is one result, a film or a series. Two
 *   streams of a series stay two: its sheet has no « Sources ».
 * - A category he hid is offered by no sheet: its rows never merge.
 * - Channels are left alone.
 */

/** What the rule reads of a result. */
export interface SearchedTitle {
    readonly title?: string | null;
    readonly type?: string | null;
    readonly xtream_id?: number | string | null;
}

/** What the rule reads of a result's category. */
export interface SearchedCategory {
    readonly name: string | null;
    readonly hidden: boolean;
}

/**
 * The rows without the copies of a film already among them, `limit` at most,
 * nor of one in `beside`.
 */
export type OnePerFilm<T> = (
    rows: readonly T[],
    limit: number,
    beside: readonly T[]
) => readonly T[];

/** The same, a few rows at a step: the phone lets a touch go in between. */
export type OnePerFilmSteps<T> = (
    ...asked: Parameters<OnePerFilm<T>>
) => Generator<void, readonly T[], void>;

const ROWS_A_STEP = 200;

/** `onePerFilmSteps`, all of them at once. */
export function onePerFilm<T extends SearchedTitle>(
    categoryOf: (row: T) => SearchedCategory | undefined,
    his: ReadonlyMap<T, number>,
    filmOf?: (row: T, categoryName: string | null) => string | null
): OnePerFilm<T> {
    const stepsOf = onePerFilmSteps(categoryOf, his, filmOf);
    return (...asked) => {
        const steps = stepsOf(...asked);
        for (;;) {
            const step = steps.next();
            if (step.done) return step.value;
        }
    };
}

/**
 * `categoryOf`: undefined for a row that never merges. `his`: his films among
 * the results, each with its place, the one that goes first the lowest.
 * `filmOf`: the film's key, or null for a row that is a copy of none.
 */
export function onePerFilmSteps<T extends SearchedTitle>(
    categoryOf: (row: T) => SearchedCategory | undefined,
    his: ReadonlyMap<T, number>,
    filmOf: (row: T, categoryName: string | null) => string | null = (
        { title },
        categoryName
    ) => filmCopyOf(title, categoryName)?.key ?? null
): OnePerFilmSteps<T> {
    /** A row's stream, then its film: none for a row that never merges. */
    const names = new Map<T, readonly string[]>();
    const namesOf = (row: T): readonly string[] => {
        let known = names.get(row);
        if (!known) {
            const category = row.type === 'live' ? undefined : categoryOf(row);
            const film =
                row.type === 'movie' && category
                    ? filmOf(row, category.name)
                    : null;
            known =
                !category || category.hidden
                    ? []
                    : [
                          `${row.type}:${row.xtream_id}`,
                          ...(film ? [`film|${film}`] : []),
                      ];
            names.set(row, known);
        }
        return known;
    };

    return function* (rows, limit, beside) {
        const hisCopies = new Map<string, T>();
        for (const row of rows
            .filter((one) => his.has(one))
            .sort((a, b) => (his.get(a) ?? 0) - (his.get(b) ?? 0))) {
            const film = namesOf(row)[1];
            if (film && !hisCopies.has(film)) hisCopies.set(film, row);
        }

        const seen = new Set<string>();
        for (const row of beside) {
            for (const name of namesOf(row)) seen.add(name);
        }
        const kept: T[] = [];
        let read = 0;
        for (const row of rows) {
            if (kept.length === limit) break;
            if (++read % ROWS_A_STEP === 0) yield;
            const first = hisCopies.get(namesOf(row)[1]) ?? row;
            const both = [...namesOf(row), ...namesOf(first)];
            if (both.some((name) => seen.has(name))) continue;
            kept.push(first);
            for (const name of both) seen.add(name);
        }
        return kept;
    };
}
