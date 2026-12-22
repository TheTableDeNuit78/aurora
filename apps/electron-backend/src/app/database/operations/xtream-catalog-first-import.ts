import { and, eq } from 'drizzle-orm';
import * as schema from '@iptvnator/shared/database/schema';
import type { AppDatabase } from '../database.types';
import { insertCategoriesWithChoices } from './category-visibility';
import {
    normalizeXtreamCategories,
    type XtreamCategoryInput,
    type XtreamCategoryValue,
} from './category.operations';
import { toXtreamContentValue } from './content.operations';
import { reconcileCompletedFavoriteCatalog } from './favorite-catalog';
import {
    checkpointOperation,
    chunkValues,
    type OperationControl,
} from './operation-control';
import {
    normalizeXtreamContentValues,
    type XtreamContentValue,
} from './xtream-content-operation-steps';
import { isNotTitleOfHis, placeKeptCategories } from './titles-of-his';
import { forgetXtreamDetailAnswers } from './xtream-detail-answers.operations';

type FirstImportType = 'live' | 'movie' | 'series';

/** As `writeXtreamContentValues`: each statement far below SQLite's limit. */
const ROWS_PER_STATEMENT = 100;

/**
 * No import ever ran (no status), or its catalog was emptied before a new one
 * (`'idle'`, written by `deleteXtreamContent`). The renderer reads both as
 * `'idle'` (`getXtreamImportStatus`).
 */
export function isNeverImportedStatus(
    status: string | null | undefined
): boolean {
    return status === null || status === undefined || status === 'idle';
}

/** What a first import wrote; null when it found the catalog taken. */
export interface XtreamFirstImportCounts {
    readonly added: number;
    readonly categoriesAdded: number;
}

/**
 * 3B-COMPTE-NEUF-PREPARE (Hugo, 3 Dec 2026 at 19:25: « il doit se faire
 * direct quand je met ma save ou un nouveau compte »): the first import of a
 * catalog, from the lists the main process downloaded, without the account
 * being opened. The same rows as an import (`saveCategories` and
 * `saveContent`: the same normalizers), then `completed`.
 *
 * Titles kept for him alone (`titles-of-his.ts`) are no catalog: the rest is
 * written around them, and they keep their ids.
 *
 * One transaction, the status and the empty catalog checked again inside it:
 * the account's route may import it meanwhile (it waits for no activity), and
 * the worker runs one transaction at a time. Either the route finds nothing
 * and imports it itself — this one then finds its rows or its `importing`
 * and writes nothing —, or it finds the whole catalog `completed`. An app
 * closed in the middle leaves nothing: the type keeps no status, and the next
 * pass imports it again. Never a half catalog marked done.
 */
export async function importXtreamCatalogFirst(
    db: AppDatabase,
    playlistId: string,
    type: FirstImportType,
    categories: XtreamCategoryInput[],
    streams: Array<Record<string, unknown>>,
    control?: OperationControl
): Promise<XtreamFirstImportCounts | null> {
    const dbType = type === 'movie' ? 'movies' : type;
    const statusKey = `xtream-import-status:${playlistId}:${type}`;
    // In the provider's order; a category listed twice counts once, the first.
    const incoming = new Map<number, XtreamCategoryValue>();
    for (const category of normalizeXtreamCategories(
        playlistId,
        categories ?? [],
        dbType
    ))
        if (!incoming.has(category.xtreamId))
            incoming.set(category.xtreamId, category);
    const ofType = and(
        eq(schema.categories.playlistId, playlistId),
        eq(schema.categories.type, dbType)
    );
    await checkpointOperation(control);

    const counts = db.transaction((tx): XtreamFirstImportCounts | null => {
        const status =
            tx
                .select({ value: schema.appState.value })
                .from(schema.appState)
                .where(eq(schema.appState.key, statusKey))
                .all()[0]?.value ?? null;
        if (!isNeverImportedStatus(status)) return null;
        const anyRow = tx
            .select({ id: schema.content.id })
            .from(schema.content)
            .innerJoin(
                schema.categories,
                eq(schema.content.categoryId, schema.categories.id)
            )
            .where(
                and(ofType, eq(schema.content.type, type), isNotTitleOfHis())
            )
            .limit(1)
            .all();
        if (anyRow.length > 0) return null;

        // The categories, their hidden choice kept (as `saveCategories`).
        const before = new Set(
            tx
                .select({ xtreamId: schema.categories.xtreamId })
                .from(schema.categories)
                .where(ofType)
                .all()
                .map((category) => category.xtreamId)
        );
        insertCategoriesWithChoices(
            tx,
            playlistId,
            placeKeptCategories(tx, playlistId, dbType, [...incoming.values()])
        );
        const written = tx
            .select({
                id: schema.categories.id,
                xtreamId: schema.categories.xtreamId,
            })
            .from(schema.categories)
            .where(ofType)
            .all();

        // The rows, as an import writes them; one per category and id.
        const unique = new Map<string, XtreamContentValue>();
        for (const value of normalizeXtreamContentValues(
            streams ?? [],
            type,
            written,
            toXtreamContentValue
        )) {
            const key = `${value.categoryId}:${value.xtreamId}`;
            if (!unique.has(key)) unique.set(key, value);
        }
        for (const chunk of chunkValues(
            [...unique.values()],
            ROWS_PER_STATEMENT
        ))
            tx.insert(schema.content)
                .values(chunk)
                .onConflictDoNothing({
                    target: [
                        schema.content.categoryId,
                        schema.content.type,
                        schema.content.xtreamId,
                    ],
                })
                .run();

        // Done with the rows it says done (as the route's `completed`).
        const updatedAt = new Date().toISOString();
        tx.insert(schema.appState)
            .values({ key: statusKey, value: 'completed', updatedAt })
            .onConflictDoUpdate({
                target: schema.appState.key,
                set: { value: 'completed', updatedAt },
            })
            .run();
        return {
            added: unique.size,
            categoriesAdded: [...incoming.keys()].filter(
                (xtreamId) => !before.has(xtreamId)
            ).length,
        };
    });
    if (!counts) return null;

    // As after `DB_SAVE_CONTENT`: kept sheets forgotten (C145 d1), never a
    // reason to fail; then the favorites relinked, as `setAppState` does.
    if (type !== 'live')
        await forgetXtreamDetailAnswers(
            db,
            playlistId,
            type === 'movie' ? 'vod' : 'series'
        ).catch((error) =>
            console.warn(
                'Kept Xtream sheets not forgotten:',
                error instanceof Error ? error.name : 'error'
            )
        );
    await reconcileCompletedFavoriteCatalog(db, statusKey, 'completed');
    return counts;
}
