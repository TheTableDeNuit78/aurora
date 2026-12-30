import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import { basename, join } from 'node:path';
import Database from 'better-sqlite3';
import { closeDatabase, getDatabasePath, initDatabase } from '../connection';
import {
    CHECK_MARK_SUFFIX,
    checkMarkedDatabase,
    markDatabaseForCheck,
    REBUILD_SUFFIX,
    type OpenDatabaseFile,
} from '../database-check';
import { isCatalogueTable } from '../database-update-copy';
import {
    changedFiles,
    fileHashes,
    JOURNAL_SUFFIXES,
    setAsideFolders,
    values,
} from './database-scenario-files';

/**
 * 4-24 c: one scenario per process, run by database-check.spec.ts in
 * Electron as plain node (better-sqlite3 is built for Electron). A damaged
 * page is made by hand: the leaf in the middle of a table (dbstat, in key
 * order) overwritten with 0xFF, the base closed. Prints what it saw, as JSON.
 */

const CONTENT_ROWS = 3000;
const RECENT_ROWS = 1000;
const WHEN = new Date(2026, 11, 16, 2, 18, 0);

const open: OpenDatabaseFile = (file, options) => {
    const connection = new Database(file, options);
    connection.pragma('busy_timeout = 5000');
    return connection;
};

const title = (id: number) => `titre-${String(id).padStart(5, '0')}`;

/** The app's schema, then his rows and the catalogue's, nothing in a -wal. */
async function filledBase(path: string): Promise<void> {
    await initDatabase();
    closeDatabase();
    const sqlite = new Database(path);
    sqlite.exec(
        "INSERT INTO playlists (id, name, type) VALUES ('p1', 'Compte 1', 'xtream')"
    );
    sqlite.exec(
        "INSERT INTO categories (id, playlist_id, name, type, xtream_id) VALUES (1, 'p1', 'Films', 'movies', 1)"
    );
    const content = sqlite.prepare(
        "INSERT INTO content (id, category_id, title, xtream_id, type) VALUES (?, 1, ?, ?, 'movie')"
    );
    const recent = sqlite.prepare(
        "INSERT INTO recently_viewed (content_id, playlist_id, viewed_at) VALUES (?, 'p1', ?)"
    );
    sqlite.transaction(() => {
        for (let id = 1; id <= CONTENT_ROWS; id++) {
            content.run(id, title(id), id);
        }
        for (let id = 1; id <= RECENT_ROWS; id++) {
            recent.run(
                id,
                `2026-12-01 10:${String(id % 60).padStart(2, '0')}:00`
            );
        }
        // The counter stays above the last row: a number never given again.
        sqlite.prepare('DELETE FROM content WHERE id = ?').run(CONTENT_ROWS);
    })();
    sqlite.pragma('wal_checkpoint(TRUNCATE)');
    sqlite.close();
}

/** The leaf in the middle of `table`, in key order, made unreadable. */
function damageMiddleLeaf(path: string, table: string): number {
    const sqlite = new Database(path, { readonly: true });
    const leaves = sqlite
        .prepare(
            "SELECT pageno, ncell FROM dbstat WHERE name = ? AND pagetype = 'leaf' ORDER BY path"
        )
        .all(table) as { pageno: number; ncell: number }[];
    const pageSize = sqlite.pragma('page_size', { simple: true }) as number;
    sqlite.close();
    assert(leaves.length >= 3, `${table}: ${leaves.length} leaves`);
    const leaf = leaves[Math.floor(leaves.length / 2)];
    damagePage(path, leaf.pageno, pageSize);
    return leaf.ncell;
}

function damagePage(path: string, pageno: number, pageSize: number): void {
    const fd = fs.openSync(path, 'r+');
    try {
        fs.writeSync(
            fd,
            Buffer.alloc(pageSize, 0xff),
            0,
            pageSize,
            (pageno - 1) * pageSize
        );
    } finally {
        fs.closeSync(fd);
    }
}

/** The ids missing from 1..last: one block, as long as the damaged page. */
function missingIds(path: string, table: string, last: number) {
    const ids = new Set(
        values(path, `SELECT id AS x FROM ${table}`) as number[]
    );
    const missing: number[] = [];
    for (let id = 1; id <= last; id++) if (!ids.has(id)) missing.push(id);
    const oneBlock = missing.every(
        (id, i) => i === 0 || id === missing[i - 1] + 1
    );
    return {
        missing: missing.length,
        oneBlock,
        first: missing[0],
        end: missing[missing.length - 1],
    };
}

function found(path: string, id: number): boolean {
    return (
        values(
            path,
            `SELECT rowid AS x FROM content_title_fts WHERE content_title_fts MATCH '"${title(id)}"'`
        ) as number[]
    ).includes(id);
}

function ftsWhole(path: string): boolean {
    const sqlite = new Database(path);
    try {
        // Rank 1: SQLite compares an external-content index with its table only then.
        sqlite.exec(
            "INSERT INTO content_title_fts (content_title_fts, rank) VALUES ('integrity-check', 1)"
        );
        return true;
    } catch {
        return false;
    } finally {
        sqlite.close();
    }
}

function check(path: string, io?: Parameters<typeof checkMarkedDatabase>[4]) {
    return checkMarkedDatabase(path, open, isCatalogueTable, WHEN, io);
}

/** Unmarked: nothing read. Marked and sound: read-only, the mark goes. */
async function checkSound() {
    const path = getDatabasePath();
    await filledBase(path);
    const unmarked = check(path).state;
    markDatabaseForCheck(path, 'weekly-check', WHEN);
    const before = fileHashes(path);
    const outcome = check(path);
    const after = fileHashes(path);
    return {
        unmarked,
        state: outcome.state,
        // The read-only connection leaves an empty -wal and its -shm (it may
        // not delete them; the next open takes them up): not a byte of data.
        changed: changedFiles(before, after),
        walBytes: fs.statSync(path + '-wal').size,
        markLeft: fs.existsSync(path + CHECK_MARK_SUFFIX),
        setAsideFolders: setAsideFolders(path).length,
    };
}

/** A page of the catalogue: the rest of content back, his tables whole. */
async function rebuildCataloguePage() {
    const path = getDatabasePath();
    await filledBase(path);
    const outboxBefore = values(
        path,
        'SELECT count(*) AS x FROM backup_outbox'
    )[0];
    const lost = damageMiddleLeaf(path, 'content');
    const damagedBytes = fs.readFileSync(path);
    markDatabaseForCheck(path, 'database-worker', WHEN);
    const outcome = check(path);
    assert(outcome.state === 'rebuilt', JSON.stringify(outcome));
    const gap = missingIds(path, 'content', CONTENT_ROWS - 1);
    return {
        ownPartial: outcome.rebuild.ownPartial,
        cataloguePartial: outcome.rebuild.cataloguePartial,
        folder: basename(outcome.folder),
        keptIsTheDamagedFile: fs
            .readFileSync(join(outcome.folder, basename(path)))
            .equals(damagedBytes),
        recentlyViewed: values(
            path,
            'SELECT count(*) AS x FROM recently_viewed'
        )[0],
        contentLostIsThePage: gap.missing === lost && gap.oneBlock,
        firstAfterThePage: values(
            path,
            `SELECT count(*) AS x FROM content WHERE id = ${gap.end + 1}`
        )[0],
        searchBeforeAndAfter: [
            found(path, gap.first - 1),
            found(path, gap.end + 1),
        ],
        ftsWhole: ftsWhole(path),
        sequence: values(
            path,
            "SELECT seq AS x FROM sqlite_sequence WHERE name = 'content'"
        )[0],
        outboxSame:
            values(path, 'SELECT count(*) AS x FROM backup_outbox')[0] ===
            outboxBefore,
        generation: values(
            path,
            'SELECT user_version AS x FROM pragma_user_version'
        )[0],
        integrity: values(
            path,
            'SELECT integrity_check AS x FROM pragma_integrity_check'
        )[0],
        leftOver: fs.existsSync(path + REBUILD_SUFFIX),
        markLeft: fs.existsSync(path + CHECK_MARK_SUFFIX),
    };
}

/** A page of his own: told, the rest of the table back. */
async function rebuildOwnPage() {
    const path = getDatabasePath();
    await filledBase(path);
    const lost = damageMiddleLeaf(path, 'recently_viewed');
    markDatabaseForCheck(path, 'epg-worker', WHEN);
    const outcome = check(path);
    assert(outcome.state === 'rebuilt', JSON.stringify(outcome));
    const gap = missingIds(path, 'recently_viewed', RECENT_ROWS);
    return {
        ownPartial: outcome.rebuild.ownPartial,
        cataloguePartial: outcome.rebuild.cataloguePartial,
        lostIsThePage: gap.missing === lost && gap.oneBlock,
        content: values(path, 'SELECT count(*) AS x FROM content')[0],
    };
}

/** A row only in the damaged base's -wal comes back with the rest. */
async function rebuildWal() {
    const path = getDatabasePath();
    await filledBase(path);
    damageMiddleLeaf(path, 'content');
    const writer = new Database(path);
    writer.pragma('wal_autocheckpoint = 0');
    writer.exec(
        "INSERT INTO playlists (id, name, type) VALUES ('p2', 'Compte 2', 'xtream')"
    );
    const copies = JOURNAL_SUFFIXES.map((suffix) =>
        fs.existsSync(path + suffix) ? fs.readFileSync(path + suffix) : null
    );
    writer.close();
    JOURNAL_SUFFIXES.forEach((suffix, i) => {
        const bytes = copies[i];
        if (bytes) fs.writeFileSync(path + suffix, bytes);
    });
    markDatabaseForCheck(path, 'database-worker', WHEN);
    const state = check(path).state;
    return {
        state,
        rowOnlyInTheWal: values(
            path,
            "SELECT id AS x FROM playlists WHERE id = 'p2'"
        ),
    };
}

/** A rebuild an earlier start left half done: cleared, done again. */
async function rebuildLeftOver() {
    const path = getDatabasePath();
    await filledBase(path);
    damageMiddleLeaf(path, 'content');
    fs.writeFileSync(path + REBUILD_SUFFIX, 'cut short');
    markDatabaseForCheck(path, 'database-worker', WHEN);
    return {
        state: check(path).state,
        leftOver: fs.existsSync(path + REBUILD_SUFFIX),
        playlists: values(path, 'SELECT count(*) AS x FROM playlists')[0],
    };
}

/** The damaged base will not move: nothing changes, the mark stays. */
async function rebuildNotKept() {
    const path = getDatabasePath();
    await filledBase(path);
    damageMiddleLeaf(path, 'content');
    markDatabaseForCheck(path, 'database-worker', WHEN);
    const before = fileHashes(path);
    const refuse = () => {
        throw Object.assign(new Error('held'), { code: 'EBUSY' });
    };
    const outcome = check(path, {
        existsSync: fs.existsSync,
        mkdirSync: fs.mkdirSync,
        renameSync: refuse,
        copyFileSync: refuse,
        rmSync: fs.rmSync,
        rmdirSync: fs.rmdirSync,
    });
    return {
        state: outcome.state,
        sameBytes: JSON.stringify(fileHashes(path)) === JSON.stringify(before),
        leftOver: fs.existsSync(path + REBUILD_SUFFIX),
        markLeft: fs.existsSync(path + CHECK_MARK_SUFFIX),
        setAsideFolders: setAsideFolders(path).length,
    };
}

/** Where a write to the rebuild fails: a row of content, an index, a counter. */
const CUTS = {
    row: { sql: /^INSERT INTO "content" /, nth: 100 },
    index: { sql: /^CREATE (UNIQUE )?INDEX/, nth: 1 },
    counter: { sql: /^UPDATE sqlite_sequence/, nth: 1 },
} as const;

/** The rebuild's file, whose `nth` write matching the cut fails as a disk error. */
function cutOpen(at: keyof typeof CUTS): OpenDatabaseFile {
    const { sql: matches, nth } = CUTS[at];
    let seen = 0;
    const fails = (sql: string) => matches.test(sql) && ++seen === nth;
    const diskError = () =>
        Object.assign(new Error('disk I/O error'), {
            code: 'SQLITE_IOERR_WRITE',
        });
    return (file, options) => {
        const connection = open(file, options);
        if (!file.endsWith(REBUILD_SUFFIX)) return connection;
        const exec = connection.exec.bind(connection);
        connection.exec = ((sql: string) => {
            if (fails(sql)) throw diskError();
            return exec(sql);
        }) as typeof connection.exec;
        const prepare = connection.prepare.bind(connection);
        connection.prepare = ((sql: string) => {
            const statement = prepare(sql);
            if (!matches.test(sql)) return statement;
            const run = statement.run.bind(statement);
            statement.run = ((...params: unknown[]) => {
                if (fails(sql)) throw diskError();
                return run(...params);
            }) as typeof statement.run;
            return statement;
        }) as unknown as typeof connection.prepare;
        return connection;
    };
}

/**
 * A write to the rebuild fails once on the way (a disk error): never taken
 * for a damaged page, nor let go — the rebuild stops, the base stays where it
 * is at the same byte, its mark kept for the next start.
 */
async function rebuildCut(at: keyof typeof CUTS) {
    const path = getDatabasePath();
    await filledBase(path);
    damageMiddleLeaf(path, 'content');
    markDatabaseForCheck(path, 'database-worker', WHEN);
    const before = fileHashes(path);
    const outcome = checkMarkedDatabase(
        path,
        cutOpen(at),
        isCatalogueTable,
        WHEN
    );
    return {
        state: outcome.state,
        error: outcome.state === 'not-rebuilt' ? outcome.error : null,
        sameBytes: JSON.stringify(fileHashes(path)) === JSON.stringify(before),
        leftOver: fs.existsSync(path + REBUILD_SUFFIX),
        markLeft: fs.existsSync(path + CHECK_MARK_SUFFIX),
        setAsideFolders: setAsideFolders(path).length,
    };
}

/** The schema's own page: nothing to take back — the open sets it aside (4-24 a). */
async function schemaUnreadable() {
    const path = getDatabasePath();
    await filledBase(path);
    damagePage(path, 1, 4096);
    markDatabaseForCheck(path, 'database-worker', WHEN);
    const before = fileHashes(path);
    const outcome = check(path);
    return {
        state: outcome.state,
        sameBytes: JSON.stringify(fileHashes(path)) === JSON.stringify(before),
        leftOver: fs.existsSync(path + REBUILD_SUFFIX),
        markLeft: fs.existsSync(path + CHECK_MARK_SUFFIX),
    };
}

/**
 * The source the e2e finds again in the rebuilt base (database-damaged.e2e.ts
 * says the same name: importing this file would run its `main`).
 */
const E2E_DAMAGED_SOURCE = 'Source gardée';

/**
 * The profile of database-damaged.e2e.ts, in ITS data folder: his source,
 * the catalogue with a damaged page, the mark a worker would have left.
 */
async function e2eProfile() {
    const path = getDatabasePath();
    await filledBase(path);
    const sqlite = new Database(path);
    sqlite
        .prepare(
            "UPDATE playlists SET name = ?, type = 'm3u-text' WHERE id = 'p1'"
        )
        .run(E2E_DAMAGED_SOURCE);
    sqlite.pragma('wal_checkpoint(TRUNCATE)');
    sqlite.close();
    damageMiddleLeaf(path, 'content');
    markDatabaseForCheck(path, 'database-worker', WHEN);
    return { base: path };
}

const SCENARIOS: Record<string, () => Promise<unknown>> = {
    'e2e-profile': e2eProfile,
    'check-sound': checkSound,
    'rebuild-catalogue-page': rebuildCataloguePage,
    'rebuild-own-page': rebuildOwnPage,
    'rebuild-wal': rebuildWal,
    'rebuild-left-over': rebuildLeftOver,
    'rebuild-not-kept': rebuildNotKept,
    'rebuild-cut-row': () => rebuildCut('row'),
    'rebuild-cut-index': () => rebuildCut('index'),
    'rebuild-cut-counter': () => rebuildCut('counter'),
    'schema-unreadable': schemaUnreadable,
};

async function main() {
    assert(
        process.env['IPTVNATOR_E2E_DATA_DIR'],
        'Never open the user database'
    );
    const scenario = SCENARIOS[process.argv[2]];
    assert(scenario, `Unknown scenario: ${process.argv[2]}`);
    const logged: string[] = [];
    console.log = () => undefined;
    console.error = (first: unknown) => logged.push(String(first));
    const seen = await scenario();
    process.stdout.write(JSON.stringify({ seen, logged }));
}

main().catch((error: unknown) => {
    process.stderr.write(String(error instanceof Error ? error.stack : error));
    process.exitCode = 1;
});
