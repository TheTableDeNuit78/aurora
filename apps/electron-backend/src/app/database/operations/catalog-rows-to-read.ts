import { eq, sql, type SQL } from 'drizzle-orm';
import * as schema from '@iptvnator/shared/database/schema';
import {
    frenchCategoryCondition,
    heardFrenchXtreamIds,
    sqlIdList,
} from '../content-language-filter';

/**
 * The rows of one type `getContent` reads (5-TRAJET-DES-LISTES-F3). With
 * « Show French content only » on, only the ones its filter may keep: the
 * titles of the categories shown, and the ones heard in French, their ids
 * read from the indexes alone. SQLite walked every film of the account
 * before, 107 249 rows for the 9 484 shown (22 Dec 2026).
 *
 * It spares reads, it decides nothing: every condition of the read stays, and
 * whatever `frenchContentConditionOf` keeps is in here. The type stays a bare
 * column: its index gives the order (behind a `+`, each row looked up by its
 * number then sorted, 62 ms instead of 56).
 */
export function catalogRowsToRead(
    playlistId: string,
    type: 'live' | 'movie' | 'series'
): SQL {
    const shown = frenchCategoryCondition(
        sql.raw('k.name'),
        sql.raw('k.playlist_id, k.type, k.xtream_id')
    );
    const ofType = eq(schema.content.type, type);
    if (!shown) return ofType;
    const heard =
        type === 'live'
            ? ''
            : sqlIdList(heardFrenchXtreamIds(playlistId, type));
    const orHeard = heard
        ? sql` UNION ALL SELECT h.id FROM content h WHERE h.xtream_id IN (${sql.raw(heard)}) AND +h.type = ${type}`
        : sql``;
    return sql`(${ofType} AND ${schema.content.id} IN (
        SELECT c.id FROM categories k CROSS JOIN content c ON c.category_id = k.id
        WHERE k.playlist_id = ${playlistId} AND c.type = ${type} AND ${shown}${orHeard}
    ))`;
}
