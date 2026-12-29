import { sql } from 'drizzle-orm';
import { CONTENT_TITLE_INDEX_IS_WHOLE_SQL } from '@iptvnator/shared/database';
import {
    onePerFilm,
    type OnePerFilm,
    type SearchedCategory,
} from '@iptvnator/shared/interfaces';
import type { AppDatabase } from '../database.types';
import { everyRow } from './xtream-content-operation-steps';

/**
 * Idea 118 (Hugo, 23 Dec 2026): a film the provider lists twice is one result
 * of the search. The rule is `onePerFilm`, shared with the phone app; here,
 * what it reads of the PC's database. The other copies are in the « Sources »
 * of the film's sheet (`title-sources-own-copies.ts`).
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
        const byId = new Map(
            categories.map(
                ({ id, name, hidden }): [number, SearchedCategory] => [
                    id,
                    { name, hidden: !!hidden },
                ]
            )
        );
        return onePerFilm(
            ({ category_id }) => byId.get(category_id),
            await readHis(db, playlistId, rows)
        );
    } catch {
        return everyRow;
    }
}
