import { and, inArray } from 'drizzle-orm';
import * as schema from '@iptvnator/shared/database/schema';
import type { AppDatabase } from '../database.types';
import {
    type CategoryRowCount,
    CONTENT_ROWS_PER_TRANSACTION,
    deleteCategoriesWhere,
    deleteContentByCategoryGroups,
} from './catalog-deletion';
import { scoreSearchTextMatch } from './content-search.util';
import { holdsNothingWatched, isNotWatched } from './titles-of-his';
import {
    checkpointOperation,
    chunkValues,
    type OperationControl,
    reportOperationProgress,
} from './operation-control';

/**
 * Rows per multi-row INSERT. Drizzle binds one parameter per column an
 * `XtreamContentValue` supplies (twelve at most — a series' backdrop is the
 * twelfth; the rest are emitted as `default`), so a statement carries 1,200
 * parameters at most, well under SQLite's 32,766 limit. A single statement
 * for a whole 5,000-row commit would exceed it.
 */
const INSERT_ROWS_PER_STATEMENT = 100;
const INSERT_STATEMENTS_PER_TRANSACTION = Math.max(
    1,
    Math.floor(CONTENT_ROWS_PER_TRANSACTION / INSERT_ROWS_PER_STATEMENT)
);

export type XtreamContentValue = {
    categoryId: number;
    title: string;
    rating: string;
    added: string;
    posterUrl: string;
    /** A series' list backdrop (H26 4-8); films and channels supply none. */
    backdropUrl?: string;
    epgChannelId?: string | null;
    tvArchive?: number | null;
    tvArchiveDuration?: number | null;
    directSource?: string | null;
    xtreamId: number;
    type: 'live' | 'movie' | 'series';
};

export function normalizeXtreamContentValues(
    streams: Array<Record<string, unknown>>,
    type: 'live' | 'movie' | 'series',
    categories: Array<{ id: number; xtreamId: number }>,
    normalizeValue: (
        stream: Record<string, unknown>,
        type: 'live' | 'movie' | 'series',
        categoryMap: Map<number, number>
    ) => XtreamContentValue | null
): XtreamContentValue[] {
    const categoryMap = new Map(
        categories.map((category) => [category.xtreamId, category.id])
    );

    return streams
        .map((stream) => normalizeValue(stream, type, categoryMap))
        .filter((value): value is XtreamContentValue => value !== null);
}

export async function writeXtreamContentValues(
    db: AppDatabase,
    values: XtreamContentValue[],
    control?: OperationControl
): Promise<{ success: boolean; count: number }> {
    const total = values.length;
    let totalInserted = 0;

    // One commit per CONTENT_ROWS_PER_TRANSACTION rows, made of
    // statement-sized chunks: see catalog-deletion.ts for why a commit every
    // 100 rows is the expensive part of a large import.
    for (const statements of chunkValues(
        chunkValues(values, INSERT_ROWS_PER_STATEMENT),
        INSERT_STATEMENTS_PER_TRANSACTION
    )) {
        await checkpointOperation(control);
        await db.transaction((tx) => {
            for (const chunk of statements) {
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
            }
        });
        const inserted = statements.reduce(
            (count, chunk) => count + chunk.length,
            0
        );
        totalInserted += inserted;
        await reportOperationProgress(control, {
            phase: 'saving-content',
            current: totalInserted,
            total,
            increment: inserted,
        });
    }

    return { success: true, count: totalInserted };
}

/**
 * Drops one content type's cached catalog: content in row-budgeted category
 * groups, then exactly the captured categories in one statement.
 *
 * With `keepWatched`, the titles of his history stay, with their categories:
 * `recently_viewed` goes with its title (a cascade), and a provider that does
 * not answer would take his history with the cache
 * (3R-REPRENDRE-DONNEES-CATALOGUE-F5).
 */
export async function deleteXtreamCacheRows(
    db: AppDatabase,
    contentRowCounts: readonly CategoryRowCount[],
    categoryIds: readonly number[],
    keepWatched: boolean
): Promise<{ success: boolean }> {
    await deleteContentByCategoryGroups(db, contentRowCounts, {
        phase: 'deleting-content',
        only: keepWatched ? isNotWatched() : undefined,
    });
    if (categoryIds.length > 0) {
        await deleteCategoriesWhere(
            db,
            and(
                inArray(schema.categories.id, [...categoryIds]),
                keepWatched ? holdsNothingWatched() : undefined
            )
        );
    }

    return { success: true };
}

const SEARCH_RESULT_LIMIT = 50;
/**
 * C144 a: when the provider's names fill the list, places kept for the
 * titles found by their French name only (`frenchScores`, the best first).
 * Without any, the list is what it was.
 */
const FRENCH_NAME_PLACES = 10;

export function rankSearchCandidates<
    TCandidate extends { title: string | null },
>(
    candidates: TCandidate[],
    searchTerm: string,
    frenchScores: ReadonlyMap<string, number> = new Map()
): TCandidate[] {
    const own: TCandidate[] = [];
    const frenchOnly: TCandidate[] = [];
    for (const item of candidates) {
        if (scoreSearchTextMatch(item.title ?? '', searchTerm) !== null) {
            own.push(item);
        } else if (item.title && frenchScores.has(item.title)) {
            frenchOnly.push(item);
        }
    }
    const french = frenchOnly
        .map((item, at) => ({
            item,
            at,
            score: frenchScores.get(item.title ?? '') ?? 0,
        }))
        .sort((a, b) => a.score - b.score || a.at - b.at)
        .map(({ item }) => item);
    const ownPlaces = Math.max(
        SEARCH_RESULT_LIMIT - french.length,
        SEARCH_RESULT_LIMIT - FRENCH_NAME_PLACES
    );
    return [...own.slice(0, ownPlaces), ...french].slice(
        0,
        SEARCH_RESULT_LIMIT
    );
}
