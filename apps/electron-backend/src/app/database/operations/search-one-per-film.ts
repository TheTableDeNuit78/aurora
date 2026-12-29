import { sql } from 'drizzle-orm';
import { CONTENT_TITLE_INDEX_IS_WHOLE_SQL } from '@iptvnator/shared/database';
import { filmCopyOf } from '@iptvnator/shared/interfaces';
import type { AppDatabase } from '../database.types';
import { everyRow, type OnePerFilm } from './xtream-content-operation-steps';

/**
 * Idea 118 (Hugo, 23 Dec 2026): a film the provider lists twice is one result
 * of the search. Its other copies are in the « Sources » of its sheet
 * (`title-sources-own-copies.ts`), which reads them by the same
 * `filmCopyOf`: nothing leaves the results that the sheet does not offer.
 *
 * - The first of them in the results' order stays; the one he last played,
 *   or keeps in his favorites, goes before it: « Reprendre » is on its sheet.
 * - One stream filed in two categories is one result, a film or a series. Two
 *   streams of a series stay two: its sheet has no « Sources ».
 * - A category he hid is offered by no sheet: its rows never merge.
 * - Channels are left alone.
 */

/** What the rule reads of a result. */
export interface SearchedRow {
    id: number;
    category_id: number;
    title: string | null;
    xtream_id: number;
    type: string;
}

interface CategoryRow {
    id: number;
    name: string | null;
    hidden: number;
}

const listOf = (values: Iterable<number>) =>
    sql`(SELECT value FROM json_each(${JSON.stringify([...new Set(values)])}))`;

/**
 * The films of `rows` he played, the last one first, then his favorites:
 * each row's place. A place kept in a film (`playback_positions`) goes by its
 * stream, whichever category it was opened from.
 */
async function readHis<T extends SearchedRow>(
    db: AppDatabase,
    playlistId: string,
    rows: readonly T[]
): Promise<ReadonlyMap<T, number>> {
    const films = rows.filter(({ type }) => type === 'movie');
    const ids = listOf(films.map(({ id }) => id));
    const streams = listOf(films.map(({ xtream_id }) => xtream_id));
    const found = (await db.all(sql`
        SELECT content_id AS id, NULL AS stream, 1 AS played, viewed_at AS at
        FROM recently_viewed WHERE content_id IN ${ids}
        UNION ALL
        SELECT NULL, content_xtream_id, 1, updated_at
        FROM playback_positions
        WHERE content_xtream_id IN ${streams}
        AND playlist_id = ${playlistId}
        AND content_type = 'vod'
        UNION ALL
        SELECT content_id, NULL, 0, added_at
        FROM favorites WHERE content_id IN ${ids}
        ORDER BY played DESC, at DESC
    `)) as { id: number | null; stream: number | null }[];

    const his = new Map<T, number>();
    found.forEach(({ id, stream }, place) => {
        for (const film of films) {
            if ((film.id === id || film.xtream_id === stream) && !his.has(film))
                his.set(film, place);
        }
    });
    return his;
}

/**
 * The rule for these candidates of one account's search. Every row when it
 * cannot be told: nothing to merge, a title index that is not whole (the
 * sheet reads the copies by it), an unreadable base.
 */
export async function readOnePerFilm<T extends SearchedRow>(
    db: AppDatabase,
    playlistId: string,
    candidates: readonly T[]
): Promise<OnePerFilm<T>> {
    const rows = candidates.filter(({ type }) => type !== 'live');
    if (rows.length < 2) return everyRow;
    try {
        const [index] = (await db.all(
            sql.raw(CONTENT_TITLE_INDEX_IS_WHOLE_SQL)
        )) as { whole: number }[];
        if (!index?.whole) return everyRow;
        const categories = (await db.all(sql`
            SELECT id, name, hidden FROM categories
            WHERE id IN ${listOf(rows.map(({ category_id }) => category_id))}
        `)) as CategoryRow[];
        const his = await readHis(db, playlistId, rows);
        return onePerFilm(
            new Map(categories.map((category) => [category.id, category])),
            his
        );
    } catch {
        return everyRow;
    }
}

function onePerFilm<T extends SearchedRow>(
    categories: ReadonlyMap<number, CategoryRow>,
    his: ReadonlyMap<T, number>
): OnePerFilm<T> {
    /** A row's stream, then its film: none for a row that never merges. */
    const names = new Map<T, readonly string[]>();
    const namesOf = (row: T): readonly string[] => {
        let known = names.get(row);
        if (!known) {
            const category = categories.get(row.category_id);
            const film =
                row.type === 'movie' && category
                    ? filmCopyOf(row.title, category.name)
                    : null;
            known =
                row.type === 'live' || !category || category.hidden
                    ? []
                    : [
                          `${row.type}:${row.xtream_id}`,
                          ...(film ? [`film|${film.key}`] : []),
                      ];
            names.set(row, known);
        }
        return known;
    };

    return (rows, limit, beside) => {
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
        for (const row of rows) {
            if (kept.length === limit) break;
            const first = hisCopies.get(namesOf(row)[1]) ?? row;
            const both = [...namesOf(row), ...namesOf(first)];
            if (both.some((name) => seen.has(name))) continue;
            kept.push(first);
            for (const name of both) seen.add(name);
        }
        return kept;
    };
}
