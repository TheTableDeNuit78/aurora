import { and, eq, sql, type SQL } from 'drizzle-orm';
import * as schema from '@iptvnator/shared/database/schema';
import type { AppDatabase } from '../database.types';
import { getAppState } from './playlist.operations';

/**
 * 3R-REPRENDRE-DONNEES-CATALOGUE-F5 (case L421, 20 Dec 2026): an account can
 * hold a few titles without its catalog — those his favorites and his history
 * point at, with their categories. « Reprendre tes données du … » brings them
 * back alone (`database-update-copy.ts`), and a failed import leaves those of
 * his history (`clearXtreamImportCache`). They are his, not a catalog: read as
 * one, they kept the import from writing the rest, and Films showed one film.
 */
const HIS_TITLES = sql.raw(
    `SELECT content_id FROM favorites WHERE content_id IS NOT NULL
        UNION ALL SELECT content_id FROM recently_viewed`
);

export function isNotTitleOfHis(): SQL {
    return sql`${schema.content.id} NOT IN (${HIS_TITLES})`;
}

/** Not in his history, whose rows go with their title (a cascade). */
export function isNotWatched(): SQL {
    return sql`${schema.content.id} NOT IN (
        SELECT content_id FROM recently_viewed)`;
}

/** Holds no title of his history: the category may go. */
export function holdsNothingWatched(): SQL {
    return sql`${schema.categories.id} NOT IN (
        SELECT watched.category_id FROM content watched
        WHERE watched.id IN (SELECT content_id FROM recently_viewed))`;
}

/** Holds no title of his: only an import writes such a category. */
function holdsNothingOfHis(): SQL {
    return sql`${schema.categories.id} NOT IN (
        SELECT his.category_id FROM content his
        WHERE his.id IN (${HIS_TITLES}))`;
}

/**
 * Whether an import wrote this catalog: any title once it is `completed`;
 * before, a title that is not only there for him.
 */
export async function hasCatalogTitles(
    db: AppDatabase,
    playlistId: string,
    type: 'live' | 'movie' | 'series'
): Promise<boolean> {
    const status = await getAppState(
        db,
        `xtream-import-status:${playlistId}:${type}`
    );
    // CROSS JOIN keeps this order: the account's categories, each looked up by
    // its titles' index. Left to choose, SQLite read every account's titles of
    // that type, and took 44 ms to say that one holds none.
    const rows = await db
        .select({ id: schema.content.id })
        .from(schema.categories)
        .crossJoin(schema.content)
        .where(
            and(
                eq(schema.content.categoryId, schema.categories.id),
                eq(schema.categories.playlistId, playlistId),
                eq(schema.content.type, type),
                status === 'completed' ? undefined : isNotTitleOfHis()
            )
        )
        .limit(1);
    return rows.length > 0;
}

type CategoryRow = typeof schema.categories.$inferInsert;
type DbCategoryType = CategoryRow['type'];

/** Whether an import wrote these categories: one holds no title of his. */
export function hasImportedCategories(
    db: Pick<AppDatabase, 'select'>,
    playlistId: string,
    type: DbCategoryType
): boolean {
    return (
        db
            .select({ id: schema.categories.id })
            .from(schema.categories)
            .where(
                and(
                    eq(schema.categories.playlistId, playlistId),
                    eq(schema.categories.type, type),
                    holdsNothingOfHis()
                )
            )
            .limit(1)
            .all().length > 0
    );
}

/**
 * The categories kept for his titles alone take their place in the provider's
 * list: « ordre du serveur » is the order of the ids (`getCategories`), and
 * kept as they are they would come first for good. Each gets a new id, its
 * titles follow. Returns the rows still to insert, in the same transaction;
 * `values` untouched once an import wrote these categories.
 */
export function placeKeptCategories(
    tx: Pick<AppDatabase, 'select' | 'update' | 'get' | 'run'>,
    playlistId: string,
    type: DbCategoryType,
    values: CategoryRow[]
): CategoryRow[] {
    const kept = new Map(
        tx
            .select({
                id: schema.categories.id,
                xtreamId: schema.categories.xtreamId,
            })
            .from(schema.categories)
            .where(
                and(
                    eq(schema.categories.playlistId, playlistId),
                    eq(schema.categories.type, type)
                )
            )
            .all()
            .map((row) => [row.xtreamId, row.id])
    );
    if (
        kept.size === 0 ||
        values.every((value) => kept.has(value.xtreamId)) ||
        hasImportedCategories(tx, playlistId, type)
    )
        return values;

    // Never an id given before: the table's counter, as AUTOINCREMENT reads it.
    const { last } = tx.get(
        sql`SELECT max(
            (SELECT coalesce(max(id), 0) FROM categories),
            (SELECT coalesce(max(seq), 0) FROM sqlite_sequence WHERE name = 'categories')
        ) AS last`
    ) as { last: number };
    // The titles follow their category one statement later; checked at commit.
    tx.run(sql`PRAGMA defer_foreign_keys = ON`);
    const missing: CategoryRow[] = [];
    values.forEach((value, at) => {
        const id = last + 1 + at;
        const keptId = kept.get(value.xtreamId);
        if (keptId === undefined) {
            missing.push({ ...value, id });
            return;
        }
        // Listed twice by the provider: the first place counts.
        kept.delete(value.xtreamId);
        tx.update(schema.categories)
            .set({ id })
            .where(eq(schema.categories.id, keptId))
            .run();
        tx.update(schema.content)
            .set({ categoryId: id })
            .where(eq(schema.content.categoryId, keptId))
            .run();
    });
    return missing;
}
