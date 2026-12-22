import type Database from 'better-sqlite3';
import { isTransientDatabaseError } from './database-file-guard';

/**
 * 4-24 c (idea 32, Hugo, 9 Dec 2026 at 20:32: « 32 oui » — « une base abîmée
 * est rebâtie table par table »): what a rebuild took back.
 */
export interface DatabaseRebuild {
    /** His tables a damaged page cut: the rows read around it are kept. */
    ownPartial: string[];
    /**
     * Catalogue tables a damaged page cut: they come back with the next
     * refresh of their source — never told as a loss.
     */
    cataloguePartial: string[];
    /** Rows taken back, all tables together. */
    rows: number;
}

interface SchemaObject {
    type: string;
    name: string;
    tbl_name: string;
    sql: string;
}

interface TableListRow {
    schema: string;
    name: string;
    type: string;
    wr: number;
}

const quote = (name: string): string => `"${name.replace(/"/g, '""')}"`;

/**
 * Rebuilds a damaged base into the fresh file `target`, as `VACUUM` would,
 * but WITHOUT STOPPING AT THE FIRST DAMAGED PAGE: the tables first (in the
 * order they were made), then each table row by row — a damaged page skips
 * its own rows, never the rest of its table —, then the indexes and the
 * triggers, made after the data as `VACUUM` makes them: a damaged index is
 * rebuilt from its table, and no trigger fires while rows come back (the
 * backup outbox would send everything again). The two FTS5 tables are filled
 * by `'rebuild'` from their content table (both are external-content:
 * `content`, `epg_programs`), their shadow tables neither made nor copied.
 *
 * Adapted from the old Aurora (`src/main/db/recuperation.ts`, D1076), better
 * on four points:
 * - HIS TABLES FIRST, the catalogue after (`isCatalogue`): a rebuild cut short
 *   has what no refresh brings back;
 * - a loss in the catalogue is never told as one: it re-downloads;
 * - the keys are off while rows come back (better-sqlite3 turns them on by
 *   default, SQLITE_DEFAULT_FOREIGN_KEYS=1): a favourite copied before its
 *   `content` row, or whose row a damaged page took, is kept;
 * - the AUTOINCREMENT counters come back from the damaged base, never lower
 *   than the rows copied: a number given out before is never given again;
 * - ONLY A READ IS SKIPPED: a write to the rebuild that fails (a full disk, a
 *   disk error) stops it — never a row lost in silence then swapped in. An
 *   index or a trigger SQLite will not make again (a duplicate a damaged
 *   index let in) is left to the open, which lays them all again
 *   (`CREATE … IF NOT EXISTS`, `ensureBackupOutbox`).
 *
 * Why not SQLite's own recovery (sqlite.org/recovery.html): it needs
 * SQLITE_ENABLE_DBPAGE_VTAB, which better-sqlite3 13.0.3 does not build
 * (`deps/defines.gypi`). Throws when the schema itself cannot be read: there
 * is nothing to take back, and the open sets the base aside (4-24 a).
 */
export function rebuildDatabase(
    damaged: Database.Database,
    target: Database.Database,
    isCatalogue: (table: string) => boolean
): DatabaseRebuild {
    const objects = damaged
        .prepare(
            'SELECT type, name, tbl_name, sql FROM sqlite_schema WHERE sql IS NOT NULL ORDER BY rowid'
        )
        .all() as SchemaObject[];
    const kinds = new Map(
        (damaged.pragma('table_list') as TableListRow[])
            .filter((row) => row.schema === 'main')
            .map((row) => [row.name, row])
    );
    const generation = damaged.pragma('user_version', {
        simple: true,
    }) as number;
    const isShadow = (name: string) => kinds.get(name)?.type === 'shadow';
    const tables = objects.filter(
        (object) =>
            object.type === 'table' &&
            !object.name.startsWith('sqlite_') &&
            !isShadow(object.name)
    );
    const done: DatabaseRebuild = {
        ownPartial: [],
        cataloguePartial: [],
        rows: 0,
    };

    target.pragma('foreign_keys = OFF');
    for (const table of tables) target.exec(table.sql);

    const ordinary = tables.filter(
        (table) => kinds.get(table.name)?.type === 'table'
    );
    const ownFirst = [
        ...ordinary.filter((table) => !isCatalogue(table.name)),
        ...ordinary.filter((table) => isCatalogue(table.name)),
    ];
    for (const table of ownFirst) {
        const columns = (
            damaged
                .prepare('SELECT name FROM pragma_table_info(?)')
                .pluck()
                .all(table.name) as string[]
        ).map(quote);
        // A table with a rowid keeps it: an FTS5 table's content_rowid and
        // every `content.id` a favourite names hang on it.
        const withRowid = kinds.get(table.name)?.wr === 0;
        const fields = (withRowid ? ['rowid', ...columns] : columns).join(', ');
        const write = target.prepare(
            `INSERT INTO ${quote(table.name)} (${fields}) VALUES (${(withRowid
                ? [0, ...columns]
                : columns
            )
                .map(() => '?')
                .join(', ')})`
        );
        const skipped = target.transaction(() =>
            withRowid
                ? copyByRowid(damaged, table.name, fields, write, done)
                : copyAtOnce(damaged, table.name, fields, write, done)
        )();
        if (!skipped) continue;
        (isCatalogue(table.name)
            ? done.cataloguePartial
            : done.ownPartial
        ).push(table.name);
        console.error(
            `[DB] Rebuild: ${table.name}, ${skipped} damaged stretch(es) skipped`
        );
    }

    restoreSequences(damaged, target, kinds.has('sqlite_sequence'));

    for (const object of objects) {
        if (object.type === 'table' || isShadow(object.tbl_name)) continue;
        try {
            target.exec(object.sql);
        } catch (error) {
            if (isTransientDatabaseError(error)) throw error;
            console.error(
                `[DB] Rebuild: ${object.type} ${object.name} not made again —`,
                error instanceof Error ? error.message : error
            );
        }
    }
    for (const table of tables) {
        if (
            kinds.get(table.name)?.type !== 'virtual' ||
            !/\busing\s+fts5\b/i.test(table.sql)
        ) {
            continue;
        }
        target
            .prepare(
                `INSERT INTO ${quote(table.name)} (${quote(table.name)}) VALUES ('rebuild')`
            )
            .run();
    }
    target.pragma(`user_version = ${Math.trunc(generation)}`);
    target.pragma('foreign_keys = ON');
    return done;
}

/**
 * The rows copied with their rowid already raised each counter; the damaged
 * base's own value comes back on top when it is higher (the numbers of rows
 * deleted before the damage are never given again).
 */
function restoreSequences(
    damaged: Database.Database,
    target: Database.Database,
    present: boolean
): void {
    if (!present) return;
    let counters: [string, number][];
    try {
        counters = damaged
            .prepare('SELECT name, seq FROM sqlite_sequence')
            .raw(true)
            .all() as [string, number][];
    } catch (error) {
        // Only the damaged base's read is let go; a write below stops the rebuild.
        console.error(
            '[DB] Rebuild: the AUTOINCREMENT counters are lost —',
            error instanceof Error ? error.message : error
        );
        return;
    }
    const raise = target.prepare(
        'UPDATE sqlite_sequence SET seq = max(seq, ?) WHERE name = ?'
    );
    const add = target.prepare(
        'INSERT INTO sqlite_sequence (name, seq) VALUES (?, ?)'
    );
    for (const [table, seq] of counters) {
        if (!raise.run(seq, table).changes) add.run(table, seq);
    }
}

/** A write to the rebuild that failed: never taken for a damaged page. */
class RebuildWriteError extends Error {
    constructor(readonly failure: unknown) {
        super('The rebuild could not be written');
    }
}

function writeRow(write: Database.Statement, row: Row): void {
    try {
        write.run(...row);
    } catch (error) {
        throw new RebuildWriteError(error);
    }
}

/** A read of the damaged base is skipped; a write rethrows what SQLite said. */
function readFailed(error: unknown): void {
    if (error instanceof RebuildWriteError) throw error.failure;
}

type Row = unknown[];

/** A WITHOUT ROWID table: in one go, to the first damaged page. 1 if cut. */
function copyAtOnce(
    damaged: Database.Database,
    table: string,
    fields: string,
    write: Database.Statement,
    done: DatabaseRebuild
): number {
    try {
        for (const row of damaged
            .prepare(`SELECT ${fields} FROM ${quote(table)}`)
            .raw(true)
            .iterate() as IterableIterator<Row>) {
            writeRow(write, row);
            done.rows++;
        }
        return 0;
    } catch (error) {
        readFailed(error);
        return 1;
    }
}

/**
 * A table with a rowid, in rowid order, SKIPPING ITS DAMAGED PAGES: a read
 * that breaks starts again at the first rowid reachable beyond
 * (`resumeAfter`). Measured by the old Aurora on a copy of Hugo's base, one
 * damaged page of the search index: stopping there lost 74 861 rows of 152 458.
 * The read starts again with « rowid >= x », never « > x »: searching past
 * the damaged page's last key goes down into that page again, and the first
 * row of the next one was lost (the test counts row by row). Returns the
 * number of stretches skipped.
 */
function copyByRowid(
    damaged: Database.Database,
    table: string,
    fields: string,
    write: Database.Statement,
    done: DatabaseRebuild
): number {
    const readFrom = damaged
        .prepare(
            `SELECT ${fields} FROM ${quote(table)} WHERE rowid >= ? ORDER BY rowid`
        )
        .raw(true);
    const firstFrom = damaged
        .prepare(
            `SELECT rowid FROM ${quote(table)} WHERE rowid >= ? ORDER BY rowid LIMIT 1`
        )
        .pluck();
    let ceiling = Number.MAX_SAFE_INTEGER;
    try {
        ceiling = Number(
            damaged
                .prepare(`SELECT max(rowid) FROM ${quote(table)}`)
                .pluck()
                .get() ?? 0
        );
    } catch {
        // The tree's right edge is damaged: search up to the largest rowid.
    }
    let from = Number.MIN_SAFE_INTEGER;
    let skipped = 0;
    for (;;) {
        let last: number | null = null;
        try {
            for (const row of readFrom.iterate(from) as IterableIterator<Row>) {
                writeRow(write, row);
                done.rows++;
                last = Number(row[0]);
            }
            return skipped;
        } catch (error) {
            readFailed(error);
            skipped++;
        }
        let next: number | null;
        if (last !== null) next = resumeAfter(firstFrom, last, ceiling);
        else {
            // Nothing read since the restart: if its first rowid is found,
            // that row itself is damaged (its overflow) — skip it; else the
            // restart fell on the damaged page again.
            try {
                const first = firstFrom.get(from) as number | undefined;
                next = first === undefined ? null : first + 1;
            } catch {
                next = resumeAfter(firstFrom, from, ceiling);
            }
        }
        if (next === null || next <= from) return skipped;
        from = next;
    }
}

/**
 * The smallest `x > after` from which « rowid >= x » reads again, or `null`
 * when nothing reads up to `ceiling`. A damaged page is only passed by going
 * down the tree further on: the step doubles up to a readable bound, then a
 * halving search comes back as close to the page as it can — a few dozen
 * descents of a few pages each.
 */
function resumeAfter(
    probe: Database.Statement,
    after: number,
    ceiling: number
): number | null {
    const readable = (x: number): boolean => {
        try {
            probe.get(x);
            return true;
        } catch {
            return false;
        }
    };
    let low = after;
    let step = 1;
    let high = Math.min(after + step, ceiling);
    while (!readable(high)) {
        if (high >= ceiling) return null;
        low = high;
        step *= 2;
        high = Math.min(after + step, ceiling);
    }
    while (high - low > 1) {
        const middle = low + Math.floor((high - low) / 2);
        if (readable(middle)) high = middle;
        else low = middle;
    }
    return high;
}
