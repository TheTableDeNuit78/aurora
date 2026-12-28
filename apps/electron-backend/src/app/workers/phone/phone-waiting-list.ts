import { sql } from 'drizzle-orm';
import type { AppDatabase } from '../../database/database.types';
import { CONTENT_ROWS_PER_TRANSACTION } from '../../database/operations/catalog-deletion';
import {
    normalizeXtreamCategories,
    type XtreamCategoryInput,
} from '../../database/operations/category.operations';
import { toXtreamContentValue } from '../../database/operations/content.operations';
import {
    checkpointOperation,
    chunkValues,
    type OperationControl,
    reportOperationProgress,
} from '../../database/operations/operation-control';
import type {
    SyncType,
    XtreamCatalogDifference,
    XtreamIncomingTitles,
} from '../../database/operations/xtream-catalog-difference';
import { normalizeXtreamContentValues } from '../../database/operations/xtream-content-operation-steps';
import type { NamedTitle } from '../../database/operations/xtream-replaced-titles';

/** Far below what the app takes at once (`PhoneBase.MAX_BODY_BYTES`). */
const ROWS_PER_QUESTION = 500;
/** Names read again only when a title of his is lost. */
const TITLES_PER_PAGE = 2000;

type SqlRunner = Pick<AppDatabase, 'run'>;

/**
 * Real tables, not TEMP ones: the app keeps those in memory, which is what the
 * list must not fill. One that a killed app left behind goes first.
 */
export function openWaitingList(db: SqlRunner): void {
    dropWaitingList(db);
    db.run(sql`CREATE TABLE catalog_waiting (
        id INTEGER PRIMARY KEY,
        category INTEGER NOT NULL,
        xtream_id INTEGER NOT NULL,
        title TEXT NOT NULL,
        rating TEXT,
        added TEXT,
        poster_url TEXT,
        backdrop_url TEXT,
        epg_channel_id TEXT,
        tv_archive INTEGER,
        tv_archive_duration INTEGER,
        direct_source TEXT,
        UNIQUE (category, xtream_id)
    )`);
    db.run(sql`CREATE TABLE catalog_pairs (
        waiting_id INTEGER PRIMARY KEY,
        kept_id INTEGER NOT NULL UNIQUE
    )`);
}

export function dropWaitingList(db: SqlRunner): void {
    db.run(sql`DROP TABLE IF EXISTS catalog_pairs`);
    db.run(sql`DROP TABLE IF EXISTS catalog_waiting`);
}

/**
 * Takes the provider's rows as they come, read as the PC reads them: the first
 * of a number listed twice in a category, none of a category not listed. A row
 * without a number names nothing: left out.
 */
export function waitingListWriter(
    db: SqlRunner,
    type: SyncType,
    categories: XtreamCategoryInput[]
): (streams: unknown[]) => void {
    // Their place in the list stands for them: a category may bear the number 0.
    const numbers = normalizeXtreamCategories('', categories, 'live').map(
        (category) => category.xtreamId
    );
    const places = numbers.map((xtreamId, at) => ({ id: at + 1, xtreamId }));
    return (streams) => {
        const rows = normalizeXtreamContentValues(
            streams as Array<Record<string, unknown>>,
            type,
            places,
            toXtreamContentValue
        ).map((value) => [
            numbers[value.categoryId - 1],
            value.xtreamId,
            value.title,
            value.rating,
            value.added,
            value.posterUrl,
            value.backdropUrl,
            value.epgChannelId,
            value.tvArchive,
            value.tvArchiveDuration,
            value.directSource,
        ]);
        for (const chunk of chunkValues(rows, ROWS_PER_QUESTION))
            db.run(sql`INSERT INTO catalog_waiting (
                category, xtream_id, title, rating, added, poster_url,
                backdrop_url, epg_channel_id, tv_archive, tv_archive_duration,
                direct_source
            ) SELECT value ->> 0, value ->> 1, value ->> 2, value ->> 3,
                value ->> 4, value ->> 5, value ->> 6, value ->> 7,
                value ->> 8, value ->> 9, value ->> 10
            FROM json_each(${JSON.stringify(chunk)})
            WHERE value ->> 1 IS NOT NULL
            ON CONFLICT DO NOTHING`);
    };
}

/** What the provider's columns change, the title apart (`xtreamProviderPatch`). */
const OTHERWISE_CHANGED = sql.raw(`(
    c.category_id IS NOT g.id
    OR coalesce(c.rating, '') IS NOT w.rating
    OR coalesce(c.added, '') IS NOT w.added
    OR coalesce(c.poster_url, '') IS NOT w.poster_url
    OR (w.backdrop_url IS NOT NULL AND c.backdrop_url IS NOT w.backdrop_url)
    OR c.epg_channel_id IS NOT w.epg_channel_id
    OR c.tv_archive IS NOT w.tv_archive
    OR c.tv_archive_duration IS NOT w.tv_archive_duration
    OR c.direct_source IS NOT w.direct_source
)`);
const RENAMED = sql.raw('c.title IS NOT w.title');
const UNPAIRED = sql.raw('w.id NOT IN (SELECT waiting_id FROM catalog_pairs)');

/**
 * The phone's (4.13): the list waits in the base, where it is compared. Only
 * numbers come back here, and the names of the few titles that are his; on the
 * PC, both lists are whole in memory (`titlesInMemory`), 104 MB for the films.
 * `listed`: how many titles the provider gave, those left out too.
 */
export function titlesInTheBase(
    db: AppDatabase,
    playlistId: string,
    type: SyncType,
    listed: number
): XtreamIncomingTitles {
    /** The account's categories of this type, `g`. */
    const mine = sql`g.playlist_id = ${playlistId} AND g.type = ${
        type === 'movie' ? 'movies' : type
    }`;
    const kept = sql`content c JOIN categories g
        ON g.id = c.category_id AND ${mine} AND c.type = ${type}`;
    /** A new category has its rows once it is written: they meet by its number. */
    const placed = sql`catalog_waiting w JOIN categories g
        ON g.xtream_id = w.category AND ${mine}`;
    const count = (from: ReturnType<typeof sql>) =>
        db.get<{ n: number }>(sql`SELECT count(*) AS n FROM ${from}`).n;

    /** The rows with no kept one, as an import writes them. */
    const write = (tx: SqlRunner, first: number, last: number) =>
        tx.run(sql`INSERT INTO content (
            category_id, title, rating, added, poster_url, backdrop_url,
            epg_channel_id, tv_archive, tv_archive_duration, direct_source,
            xtream_id, type
        ) SELECT g.id, w.title, w.rating, w.added, w.poster_url,
            w.backdrop_url, w.epg_channel_id, w.tv_archive,
            w.tv_archive_duration, w.direct_source, w.xtream_id, ${type}
        FROM ${placed}
        WHERE w.id BETWEEN ${first} AND ${last} AND ${UNPAIRED}
        ORDER BY w.id
        ON CONFLICT (category_id, type, xtream_id) DO NOTHING`);

    const difference = (keptCount: number): XtreamCatalogDifference => ({
        keptCount,
        incomingCount: count(sql`catalog_waiting`),
        kept: {
            numbered: (xtreamIds) =>
                db.all<NamedTitle>(sql`SELECT c.xtream_id AS xtreamId, c.title
                    FROM ${kept} WHERE c.xtream_id IN (
                        SELECT value FROM json_each(${JSON.stringify([...xtreamIds])}))
                    ORDER BY c.id`),
        },
        incoming: {
            all: () => everyWaitingTitle(db),
            numbered: (xtreamIds) =>
                db.all<NamedTitle>(sql`SELECT w.xtream_id AS xtreamId, w.title
                    FROM catalog_waiting w WHERE w.xtream_id IN (
                        SELECT value FROM json_each(${JSON.stringify([...xtreamIds])}))
                    ORDER BY w.id`),
        },
        removed: db.all<{ id: number; xtreamId: number }>(sql`
            SELECT c.id, c.xtream_id AS xtreamId FROM ${kept}
            WHERE c.id NOT IN (SELECT kept_id FROM catalog_pairs)
            ORDER BY c.id`),
        placeNewCategories: () => undefined,
        writeChanged: async (control) => {
            const changed = db.all<{
                id: number;
                xtreamId: number;
                renamed: number;
            }>(sql`SELECT w.id, c.xtream_id AS xtreamId, ${RENAMED} AS renamed
                FROM ${placed}
                JOIN catalog_pairs p ON p.waiting_id = w.id
                JOIN content c ON c.id = p.kept_id
                WHERE ${RENAMED} OR ${OTHERWISE_CHANGED}
                ORDER BY w.id`);
            for (const chunk of chunkValues(
                changed,
                CONTENT_ROWS_PER_TRANSACTION
            )) {
                await checkpointOperation(control);
                const among = sql`c.id = p.kept_id AND p.waiting_id = w.id
                    AND w.id BETWEEN ${chunk[0].id} AND ${chunk[chunk.length - 1].id}`;
                db.transaction((tx) => {
                    tx.run(sql`UPDATE content AS c SET
                        category_id = g.id,
                        rating = w.rating,
                        added = w.added,
                        poster_url = w.poster_url,
                        backdrop_url = coalesce(w.backdrop_url, c.backdrop_url),
                        epg_channel_id = w.epg_channel_id,
                        tv_archive = w.tv_archive,
                        tv_archive_duration = w.tv_archive_duration,
                        direct_source = w.direct_source
                        FROM ${placed} JOIN catalog_pairs p
                        WHERE ${among} AND ${OTHERWISE_CHANGED}`);
                    // Apart: naming a title again folds it for the search.
                    tx.run(sql`UPDATE content AS c SET
                        title = w.title,
                        tmdb_id = NULL,
                        release_year = NULL,
                        original_title = NULL,
                        backdrop_url = ${
                            type === 'movie' ? null : sql`c.backdrop_url`
                        }
                        FROM catalog_waiting w JOIN catalog_pairs p
                        WHERE ${among} AND ${RENAMED}`);
                });
            }
            return {
                updated: changed.length,
                renamed: changed
                    .filter((row) => row.renamed)
                    .map((row) => row.xtreamId),
            };
        },
        writeAdded: (control) => writeAdded(db, write, control),
    });

    return {
        none: listed === 0,
        writeAll: (tx) => {
            const total = count(sql`catalog_waiting`);
            // Their ids follow one another: one kept out took none.
            for (let at = 1; at <= total; at += CONTENT_ROWS_PER_TRANSACTION)
                write(tx, at, at + CONTENT_ROWS_PER_TRANSACTION - 1);
            return total;
        },
        compare: () => {
            const keptCount = count(kept);
            // As `pairXtreamRows`: on the category and the number first…
            db.run(sql`INSERT INTO catalog_pairs (waiting_id, kept_id)
                SELECT w.id, c.id FROM ${placed}
                JOIN content c ON c.category_id = g.id AND c.type = ${type}
                    AND c.xtream_id = w.xtream_id`);
            // … then on the number alone, each kept row given once.
            db.run(sql`INSERT INTO catalog_pairs (waiting_id, kept_id)
                SELECT came.id, was.id FROM (
                    SELECT w.id, w.xtream_id, row_number() OVER (
                        PARTITION BY w.xtream_id ORDER BY w.id) AS turn
                    FROM catalog_waiting w WHERE ${UNPAIRED}
                ) came JOIN (
                    SELECT c.id, c.xtream_id, row_number() OVER (
                        PARTITION BY c.xtream_id ORDER BY c.id) AS turn
                    FROM ${kept}
                    WHERE c.id NOT IN (SELECT kept_id FROM catalog_pairs)
                ) was ON was.xtream_id = came.xtream_id AND was.turn = came.turn`);
            return difference(keptCount);
        },
    };
}

/** Page by page: never the whole list. */
function* everyWaitingTitle(db: AppDatabase): Iterable<NamedTitle> {
    for (let last = 0; ;) {
        const page = db.all<NamedTitle & { id: number }>(sql`
            SELECT w.id, w.xtream_id AS xtreamId, w.title
            FROM catalog_waiting w WHERE w.id > ${last}
            ORDER BY w.id LIMIT ${TITLES_PER_PAGE}`);
        if (page.length === 0) return;
        yield* page;
        last = page[page.length - 1].id;
    }
}

async function writeAdded(
    db: AppDatabase,
    write: (tx: SqlRunner, first: number, last: number) => unknown,
    control?: OperationControl
) {
    const added = db.all<{ id: number; xtreamId: number; added: string }>(sql`
        SELECT w.id, w.xtream_id AS xtreamId, w.added
        FROM catalog_waiting w WHERE ${UNPAIRED} ORDER BY w.id`);
    let current = 0;
    for (const chunk of chunkValues(added, CONTENT_ROWS_PER_TRANSACTION)) {
        await checkpointOperation(control);
        write(db, chunk[0].id, chunk[chunk.length - 1].id);
        current += chunk.length;
        await reportOperationProgress(control, {
            phase: 'saving-content',
            current,
            total: added.length,
            increment: chunk.length,
        });
    }
    return added;
}
