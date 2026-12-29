import { and, inArray, type Placeholder, sql } from 'drizzle-orm';
import * as schema from '@iptvnator/shared/database/schema';
import {
    createShortTermRank,
    rankedByShortTerm,
} from '@iptvnator/shared/interfaces';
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
export const INSERT_ROWS_PER_STATEMENT = 100;
const insertStatementsPerTransaction = (
    rows = CONTENT_ROWS_PER_TRANSACTION
): number => Math.max(1, Math.floor(rows / INSERT_ROWS_PER_STATEMENT));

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

/**
 * Every field a value may carry: the record makes the compiler refuse a field
 * left out or one `XtreamContentValue` does not have. Plain data, so loading
 * this module calls nothing of drizzle — ten specs of `operations/` and their
 * shared helpers replace `drizzle-orm` with a fake that has no
 * `sql.placeholder`.
 */
const CONTENT_VALUE_FIELD_SET: Readonly<
    Record<keyof XtreamContentValue, true>
> = {
    categoryId: true,
    title: true,
    rating: true,
    added: true,
    posterUrl: true,
    backdropUrl: true,
    epgChannelId: true,
    tvArchive: true,
    tvArchiveDuration: true,
    directSource: true,
    xtreamId: true,
    type: true,
};

const CONTENT_VALUE_FIELDS = Object.keys(CONTENT_VALUE_FIELD_SET) as Array<
    keyof XtreamContentValue
>;

/**
 * One row of the full chunk's statement: every field a value may carry, bound
 * by name — the names `fullChunkPlaceholderValues` binds. Built only when the
 * statement is prepared.
 */
function placeholderRow(
    row: number
): Record<keyof XtreamContentValue, Placeholder> {
    const placeholders = {} as Record<keyof XtreamContentValue, Placeholder>;
    for (const field of CONTENT_VALUE_FIELDS) {
        placeholders[field] = sql.placeholder(`${field}_${row}`);
    }
    return placeholders;
}

/** A row already there (its category, type and id) is skipped. */
const CONTENT_IDENTITY_CONFLICT = {
    target: [
        schema.content.categoryId,
        schema.content.type,
        schema.content.xtreamId,
    ],
};

type ContentInserter = Pick<AppDatabase, 'insert'>;

/** Writes one chunk of at most INSERT_ROWS_PER_STATEMENT rows, with `tx`. */
export type ContentChunkWriter = (
    tx: ContentInserter,
    chunk: XtreamContentValue[]
) => void;

function prepareFullChunkInsert(db: ContentInserter) {
    return db
        .insert(schema.content)
        .values(
            Array.from({ length: INSERT_ROWS_PER_STATEMENT }, (_, row) =>
                placeholderRow(row)
            )
        )
        .onConflictDoNothing(CONTENT_IDENTITY_CONFLICT)
        .prepare();
}

function fullChunkPlaceholderValues(
    chunk: readonly XtreamContentValue[]
): Record<string, unknown> {
    const bound: Record<string, unknown> = {};
    chunk.forEach((value, row) => {
        for (const field of CONTENT_VALUE_FIELDS)
            bound[`${field}_${row}`] = value[field] ?? null;
    });
    return bound;
}

/**
 * 3R-IMPORT-SERIES-LENTEUR-NUIT21-F2 (the 2, 21 Dec 2026: the series import
 * slower since 9e2eafa5ca): preparing an INSERT on `content` compiles the
 * title index's insert trigger into it — 103 nested replace() since that
 * commit (content-title-fold.ts) — and a builder's `.run()` prepares a new
 * statement on every call: one compilation per 100 rows, ~255 for 25,435
 * series. The full chunks of one writer now share a single statement,
 * prepared on its first use; a last, shorter chunk keeps the builder's own.
 *
 * The statement belongs to the connection, not to a transaction: it runs in
 * whichever one `tx` holds. A field left undefined is bound as NULL, which is
 * what the builder writes for it (`null`: no column of `content` has a
 * default), so both write the same rows.
 */
export function contentChunkWriter(db: ContentInserter): ContentChunkWriter {
    let fullChunk: ReturnType<typeof prepareFullChunkInsert> | undefined;
    return (tx, chunk) => {
        if (chunk.length !== INSERT_ROWS_PER_STATEMENT) {
            tx.insert(schema.content)
                .values(chunk)
                .onConflictDoNothing(CONTENT_IDENTITY_CONFLICT)
                .run();
            return;
        }
        fullChunk ??= prepareFullChunkInsert(db);
        fullChunk.run(fullChunkPlaceholderValues(chunk));
    };
}

export async function writeXtreamContentValues(
    db: AppDatabase,
    values: XtreamContentValue[],
    control?: OperationControl
): Promise<{ success: boolean; count: number }> {
    const total = values.length;
    let totalInserted = 0;
    const writeChunk = contentChunkWriter(db);

    // One commit per CONTENT_ROWS_PER_TRANSACTION rows, made of
    // statement-sized chunks: see catalog-deletion.ts for why a commit every
    // 100 rows is the expensive part of a large import.
    for (const statements of chunkValues(
        chunkValues(values, INSERT_ROWS_PER_STATEMENT),
        insertStatementsPerTransaction(control?.rowsPerTransaction)
    )) {
        await checkpointOperation(control);
        await db.transaction((tx) => {
            for (const chunk of statements) writeChunk(tx, chunk);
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

export const SEARCH_RESULT_LIMIT = 50;
/**
 * C144 a: when the provider's names fill the list, places kept for the
 * titles found by their French name only (`frenchScores`, the best first).
 * Without any, the list is what it was.
 */
const FRENCH_NAME_PLACES = 10;

/**
 * The rows without the copies of a film already among them, `limit` at most,
 * nor of one in `beside`.
 */
export type OnePerFilm<T> = (
    rows: readonly T[],
    limit: number,
    beside: readonly T[]
) => readonly T[];

/** Every row, as before the rule. */
export const everyRow = <T>(rows: readonly T[]): readonly T[] => rows;

/**
 * The 50 results of a search, one per film (`onePerFilm`, idea 118): the
 * places the copies leave go to the next titles. A title found by its French
 * name is left out only beside a row sure to stay, whatever the places kept;
 * its copy among the last ones leaves at the end, and the next title comes.
 * A term of two letters keeps the names that start with it, its whole word
 * first (`rankedByShortTerm`, idea 117).
 */
export function rankSearchCandidates<
    TCandidate extends { title: string | null },
>(
    candidates: TCandidate[],
    searchTerm: string,
    frenchScores: ReadonlyMap<string, number> = new Map(),
    onePerFilm: OnePerFilm<TCandidate> = everyRow
): TCandidate[] {
    const titleOf = ({ title }: TCandidate) => title ?? '';
    const shortTermRank = createShortTermRank(searchTerm);
    const own: TCandidate[] = [];
    const frenchOnly: TCandidate[] = [];
    for (const item of candidates) {
        const rank = shortTermRank
            ? shortTermRank(titleOf(item))
            : scoreSearchTextMatch(titleOf(item), searchTerm);
        if (rank !== null) {
            own.push(item);
        } else if (item.title && frenchScores.has(item.title)) {
            frenchOnly.push(item);
        }
    }
    const ownRows = onePerFilm(
        rankedByShortTerm(own, searchTerm, titleOf),
        SEARCH_RESULT_LIMIT,
        []
    );
    const frenchRows = frenchOnly
        .map((item, at) => ({
            item,
            at,
            score: frenchScores.get(item.title ?? '') ?? 0,
        }))
        .sort((a, b) => a.score - b.score || a.at - b.at)
        .map(({ item }) => item);
    const french = onePerFilm(
        frenchRows,
        SEARCH_RESULT_LIMIT,
        ownRows.slice(0, SEARCH_RESULT_LIMIT - FRENCH_NAME_PLACES)
    );
    const ownPlaces = Math.max(
        SEARCH_RESULT_LIMIT - french.length,
        SEARCH_RESULT_LIMIT - FRENCH_NAME_PLACES
    );
    const shown = [
        ...ownRows.slice(0, ownPlaces),
        ...french,
        ...ownRows.slice(ownPlaces),
    ];
    return onePerFilm(shown, SEARCH_RESULT_LIMIT, []).slice(
        0,
        SEARCH_RESULT_LIMIT
    );
}
