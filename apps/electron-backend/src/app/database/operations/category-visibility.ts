import { eq, inArray, like, sql } from 'drizzle-orm';
import * as schema from '@iptvnator/shared/database/schema';
import {
    parseXtreamCategoryVisibility,
    XTREAM_CATEGORY_VISIBILITY_PREFIX,
    xtreamCategoryVisibilityKey,
    type XtreamCategoryVisibility,
} from '@iptvnator/shared/interfaces/xtream-category-visibility';
import type { AppDatabase } from '../database.types';
import { chunkValues } from './operation-control';

type VisibilityDatabase = Pick<
    AppDatabase,
    'select' | 'insert' | 'update' | 'delete'
>;
const identity = (row: { categoryType: string; xtreamId: number }) =>
    `${row.categoryType}:${row.xtreamId}`;

function readVisibility(db: Pick<AppDatabase, 'select'>, playlistId: string) {
    const row = db
        .select()
        .from(schema.appState)
        .where(eq(schema.appState.key, xtreamCategoryVisibilityKey(playlistId)))
        .get();
    return row?.value
        ? parseXtreamCategoryVisibility(row.value).categories
        : [];
}

/** `<type>:<xtream id>` → the hidden choice made for it. */
function readChoices(
    db: Pick<AppDatabase, 'select'>,
    playlistId: string
): Map<string, boolean> {
    return new Map(
        readVisibility(db, playlistId).map((row) => [identity(row), row.hidden])
    );
}

function withChoices<
    T extends { type: string; xtreamId: number; hidden?: boolean | null },
>(choices: Map<string, boolean>, values: T[]): T[] {
    return values.map((row) => {
        const hidden = choices.get(`${row.type}:${row.xtreamId}`);
        return hidden === undefined ? row : { ...row, hidden };
    });
}

/** Native rows and the explicit choices commit together, even across process exit. */
export function updateExplicitCategoryVisibility(
    db: AppDatabase,
    ids: number[],
    hidden: boolean
): void {
    if (typeof hidden !== 'boolean')
        throw new Error('Invalid category visibility.');
    const requested = [...new Set(ids)];
    db.transaction((tx) => {
        const groups = new Map<
            string,
            XtreamCategoryVisibility['categories']
        >();
        for (let offset = 0; offset < requested.length; offset += 1000) {
            const batch = requested.slice(offset, offset + 1000);
            const rows = tx
                .select()
                .from(schema.categories)
                .where(inArray(schema.categories.id, batch))
                .all();
            if (rows.length !== batch.length)
                throw new Error('Selected categories are no longer available.');
            tx.update(schema.categories)
                .set({ hidden })
                .where(inArray(schema.categories.id, batch))
                .run();
            for (const row of rows) {
                const values = groups.get(row.playlistId) ?? [];
                values.push({
                    categoryType: row.type,
                    xtreamId: row.xtreamId,
                    hidden,
                });
                groups.set(row.playlistId, values);
            }
        }
        for (const [playlistId, changed] of groups) {
            const state: XtreamCategoryVisibility = {
                version: 1,
                categories: [
                    ...new Map(
                        [...readVisibility(tx, playlistId), ...changed].map(
                            (row) => [identity(row), row]
                        )
                    ).values(),
                ],
            };
            const record = {
                key: xtreamCategoryVisibilityKey(playlistId),
                value: JSON.stringify(state),
                updatedAt: new Date().toISOString(),
            };
            tx.insert(schema.appState)
                .values(record)
                .onConflictDoUpdate({
                    target: schema.appState.key,
                    set: record,
                })
                .run();
        }
    });
}

/**
 * The backup's queue (`BACKUP_OUTBOX_TABLE`, `backup-outbox.ts:33`) and a
 * category's key in it, `<account> char(31) <type> char(31) <xtream id>`
 * (`backup-kind-category.ts:33-35`); written here, not imported, so that
 * this file stays free of the database library (its specs fake the base).
 */
const OUTBOX = sql.raw('backup_outbox');
const SEP = String.fromCharCode(31);

type CategoryRow = typeof schema.categories.$inferInsert;
type CategoryWriter = Pick<AppDatabase, 'select' | 'insert' | 'get' | 'run'>;
interface QueuedMark {
    seq: number;
    op: string;
    changed_at: number;
}

/**
 * An import's categories (first import, daily update, `saveCategories`),
 * each with its explicit hidden choice, written in the caller's transaction:
 * only explicit native choices may override defaults from an interrupted
 * import.
 *
 * A row the choice hides fires `category_ins`, which queues it for the
 * backup as changed now. But the choice is already in Firebase or already
 * queued (a click marks its rows; the read-back keeps Firebase's): the mark
 * would only echo it, under this PC's date and name, over a newer change
 * made on another PC (3R-FIREBASE-PC-NEUF-VERIF). So the marks this insert
 * posts for those rows are taken back in the same transaction, and a mark
 * queued before (a click not sent yet) is put back exactly as it was: the
 * trigger replaces a mark, it would look newer. A row hidden for another
 * reason keeps its mark; without the queue (`ensureBackupOutbox` failed,
 * `connection.ts:1290-1293`) there is nothing to take back.
 */
export function insertCategoriesWithChoices(
    tx: CategoryWriter,
    playlistId: string,
    values: CategoryRow[]
): void {
    const choices = readChoices(tx, playlistId);
    const applied = withChoices(choices, values);
    const echoes: string[] = [];
    for (const row of applied)
        if (choices.get(`${row.type}:${row.xtreamId}`) === true)
            echoes.push(
                `${row.playlistId}${SEP}${row.type}${SEP}${row.xtreamId}`
            );
    const before =
        echoes.length > 0 && hasQueue(tx) ? queuedMarks(tx, echoes) : null;
    for (const chunk of chunkValues(applied, 1000))
        tx.insert(schema.categories)
            .values(chunk)
            .onConflictDoNothing({
                target: [
                    schema.categories.playlistId,
                    schema.categories.type,
                    schema.categories.xtreamId,
                ],
            })
            .run();
    if (before !== null) putBackMarks(tx, before);
}

function hasQueue(tx: CategoryWriter): boolean {
    const found = tx.get(
        sql`SELECT 1 AS one FROM sqlite_master WHERE type = 'table' AND name = 'backup_outbox'`
    );
    return found !== undefined && found !== null;
}

/** Each key's mark as queued now, or `null`. */
function queuedMarks(
    tx: CategoryWriter,
    keys: string[]
): Map<string, QueuedMark | null> {
    const marks = new Map<string, QueuedMark | null>();
    for (const key of keys) {
        const mark = tx.get(
            sql`SELECT seq, op, changed_at FROM ${OUTBOX} WHERE kind = 'category' AND item_key = ${key}`
        ) as QueuedMark | undefined;
        marks.set(key, mark ?? null);
    }
    return marks;
}

/** Each key's mark from the insert taken back; one queued before, put back as it was. */
function putBackMarks(
    tx: CategoryWriter,
    before: Map<string, QueuedMark | null>
): void {
    before.forEach((mark, key) => {
        tx.run(
            sql`DELETE FROM ${OUTBOX} WHERE kind = 'category' AND item_key = ${key}`
        );
        if (mark !== null)
            tx.run(
                sql`INSERT INTO ${OUTBOX} (seq, kind, item_key, op, changed_at) VALUES (${mark.seq}, 'category', ${key}, ${mark.op}, ${mark.changed_at})`
            );
    });
}

export function deleteExplicitCategoryVisibility(
    db: Pick<VisibilityDatabase, 'delete'>,
    playlistId?: string
): void {
    db.delete(schema.appState)
        .where(
            playlistId
                ? eq(
                      schema.appState.key,
                      xtreamCategoryVisibilityKey(playlistId)
                  )
                : like(
                      schema.appState.key,
                      XTREAM_CATEGORY_VISIBILITY_PREFIX + '%'
                  )
        )
        .run();
}
