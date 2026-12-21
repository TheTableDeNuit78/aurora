import { and, eq, sql } from 'drizzle-orm';
import * as schema from '@iptvnator/shared/database/schema';
import {
    ALSO_IN_FRENCH_CATEGORY_IDS,
    ALSO_IN_FRENCH_CATEGORY_NAME,
} from '@iptvnator/shared/interfaces';
import type { AppDatabase } from '../database.types';
import {
    heardFrenchCondition,
    heardFrenchXtreamIds,
    movedToAlsoInFrenchCondition,
    sqlIdList,
} from '../content-language-filter';
import { selectContentFields } from './content-fields';
import { enabledXtreamCatalogCondition } from './xtream-content-selection';

/**
 * « Aussi en français » (C142 a, Hugo, 25 Nov 2026 at 16:22: « je ne veux
 * pas cacher un film en fr »): the titles heard in French whose own category
 * stays hidden for its language are ranged under one category, first in
 * Films and in Séries — the store shows the titles of shown categories only
 * (`visibleStreamsOfType`). No database row: `getCategories` adds it while
 * one such title exists, `getContent` gives them its id.
 */
export interface AlsoInFrenchCategoryRow {
    id: number;
    playlist_id: string;
    name: string;
    type: 'movies' | 'series';
    xtream_id: number;
    hidden: boolean;
}

const contentTypeOf = (type: 'movies' | 'series') =>
    type === 'movies' ? ('movie' as const) : ('series' as const);

/**
 * The category, while one title heard in French lives in a category hidden
 * for its language — neither shown by hand (C40 B) nor hidden by Hugo
 * himself, whose choice stands.
 */
export async function alsoInFrenchCategory(
    db: AppDatabase,
    playlistId: string,
    type: 'live' | 'movies' | 'series'
): Promise<AlsoInFrenchCategoryRow | null> {
    if (type === 'live') return null;
    const contentType = contentTypeOf(type);
    // One read, from the heard ids (`idx_content_xtream`): CROSS JOIN keeps
    // `content` the outer loop, so SQLite looks the ids up instead of walking
    // the titles of the shown categories. In a category of another language
    // not shown by hand, the French filter is false but for a heard title:
    // `heardFrenchCondition` alone, without the filter's second id list and
    // its rule: 2.6 → 1.6 ms on 2,000 titles heard, same row (25 Nov 2026,
    // `notes/fenetre-1-25nov/s1-6-diag-categories.txt`). The type behind a
    // `+`: the bare column makes SQLite walk `idx_content_type`, every film of
    // the base, when no heard title is found early (25 ms instead of 2.8).
    const heard = sqlIdList(heardFrenchXtreamIds(playlistId, contentType));
    if (!heard) return null;
    const conditions = and(
        eq(schema.categories.playlistId, playlistId),
        eq(schema.categories.type, type),
        eq(schema.categories.hidden, false),
        sql`+${schema.content.type} = ${contentType}`,
        enabledXtreamCatalogCondition(),
        movedToAlsoInFrenchCondition(),
        heardFrenchCondition()
    );
    const found = (await db.all(sql`
        SELECT ${schema.content.id} AS id
        FROM ${schema.content} CROSS JOIN ${schema.categories}
            ON ${schema.content.categoryId} = ${schema.categories.id}
        WHERE ${schema.content.xtreamId} IN (${sql.raw(heard)}) AND ${conditions}
        LIMIT 1
    `)) as { id: number }[];
    if (found.length === 0) return null;
    const id = ALSO_IN_FRENCH_CATEGORY_IDS[type];
    return {
        id,
        playlist_id: playlistId,
        name: ALSO_IN_FRENCH_CATEGORY_NAME,
        type,
        xtream_id: id,
        hidden: false,
    };
}

/**
 * `getContent`'s fields: a row of a category hidden for its language (the
 * filter let it through, so it is heard in French) takes the category's id.
 * Without a title heard in French for this account and type, the usual ones.
 */
export function contentFieldsWithAlsoInFrench(
    playlistId: string,
    type: 'live' | 'movie' | 'series'
) {
    const fields = selectContentFields();
    if (type === 'live') return fields;
    const heard = sqlIdList(heardFrenchXtreamIds(playlistId, type));
    if (!heard) return fields;
    const id =
        ALSO_IN_FRENCH_CATEGORY_IDS[type === 'movie' ? 'movies' : 'series'];
    // Only a heard title can be in a category hidden for its language here:
    // its id, tested natively first, spares the category's JavaScript test
    // to every other row (25 Nov 2026, `s1-6-mesure-getcontent.txt`).
    return {
        ...fields,
        category_id: sql<number>`CASE WHEN ${schema.content.xtreamId} IN (${sql.raw(heard)}) AND ${schema.categories.hidden} = 0 AND ${movedToAlsoInFrenchCondition()} THEN ${id} ELSE ${schema.content.categoryId} END`,
    };
}
