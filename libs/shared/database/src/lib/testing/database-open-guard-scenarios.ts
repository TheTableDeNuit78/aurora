import assert from 'node:assert/strict';
import {
    existsSync,
    readdirSync,
    readFileSync,
    unlinkSync,
    writeFileSync,
} from 'node:fs';
import { basename, dirname, join } from 'node:path';
import Database from 'better-sqlite3';
import { ensureActivitySchema } from '../activity-sync/activity-schema';
import {
    closeDatabase,
    databaseSetAsideAtOpen,
    getDatabase,
    getDatabasePath,
    initDatabase,
} from '../connection';
import { setAsideDatabase } from '../database-file-guard';
import { ensureFavoriteSchema } from '../favorites-sync/favorites-schema';
import { ensureHistorySchema } from '../history-sync/history-sqlite';
import {
    setTooRecentDatabaseHandler,
    type TooRecentDatabaseChoice,
} from '../schema-generation';
import {
    changedData,
    columnNames,
    fileHashes,
    generation,
    JOURNAL_SUFFIXES,
    newerBase,
    newerRow,
    openOnce,
    openSetsSchemaUp,
    setAsideFolders,
    tableNames,
    values,
} from './database-scenario-files';
import { schemaFingerprint } from './schema-fingerprint';

/**
 * 4-24: one scenario per process (the connection module keeps its base for
 * the process), run by database-open-guard.spec.ts in Electron as plain node
 * — better-sqlite3 is built for Electron. Prints what it saw, as JSON.
 */

/** A file of zeros: no SQLite header, « file is not a database ». */
async function unreadable() {
    const path = getDatabasePath();
    const zeros = Buffer.alloc(4096);
    writeFileSync(path, zeros);
    const first = await openOnce();
    if (first.rejected) return { rejected: first.rejected };
    assert(first.setAside, 'set aside');
    const kept = readFileSync(join(first.setAside.folder, basename(path)));
    const second = await openOnce();
    return {
        rejected: null,
        reason: first.setAside.reason,
        folder: basename(first.setAside.folder),
        keptIsTheOldFile: kept.equals(zeros),
        freshHasPlaylists: tableNames(path).includes('playlists'),
        secondOpen: second,
        setAsideFolders: setAsideFolders(path).length,
    };
}

/**
 * A row that lives only in the `-wal` (the connection that wrote it is still
 * open: nothing folded it into the base). Set aside, the base keeps it: its
 * journal moved with it, under its own name.
 */
function walRow() {
    const path = getDatabasePath();
    const writer = join(dirname(path), 'writer.db');
    const sqlite = new Database(writer);
    sqlite.pragma('journal_mode = WAL');
    sqlite.pragma('wal_autocheckpoint = 0');
    sqlite.exec('CREATE TABLE t (x TEXT)');
    sqlite.pragma('wal_checkpoint(TRUNCATE)');
    sqlite.prepare('INSERT INTO t (x) VALUES (?)').run('only-in-the-wal');
    // The writer's files, as a crash would leave them (read with every
    // sharing flag: SQLite still holds them).
    for (const suffix of JOURNAL_SUFFIXES) {
        writeFileSync(path + suffix, readFileSync(writer + suffix));
    }
    sqlite.close();
    const baseAlone = join(dirname(path), 'base-alone.db');
    writeFileSync(baseAlone, readFileSync(path));

    const folder = setAsideDatabase(path, 'unreadable');
    assert(folder, 'set aside');
    return {
        rowInTheBaseAlone: values(baseAlone, 'SELECT x FROM t'),
        leftBeside: JOURNAL_SUFFIXES.filter((suffix) =>
            existsSync(path + suffix)
        ),
        inTheFolder: readdirSync(folder).sort(),
        rowInTheSetAsideBase: values(
            join(folder, basename(path)),
            'SELECT x FROM t'
        ),
    };
}

/**
 * A `content` table without the app's columns: creating its index on `type`
 * throws, so the schema cannot set up on this base.
 */
async function migrationFailed() {
    const path = getDatabasePath();
    const old = new Database(path);
    old.exec('CREATE TABLE content (x TEXT)');
    old.prepare('INSERT INTO content (x) VALUES (?)').run('kept-row');
    old.close();
    const first = await openOnce();
    if (first.rejected) return { rejected: first.rejected };
    assert(first.setAside, 'set aside');
    const keptBase = join(first.setAside.folder, basename(path));
    return {
        rejected: null,
        reason: first.setAside.reason,
        folder: basename(first.setAside.folder),
        rowInTheSetAsideBase: values(keptBase, 'SELECT x FROM content'),
        journalsLeftInTheFolder: readdirSync(first.setAside.folder).filter(
            (name) => name !== basename(path)
        ),
        freshContentHasXtreamId: columnNames(path, 'content').includes(
            'xtream_id'
        ),
        setAsideFolders: setAsideFolders(path).length,
    };
}

/** A healthy base opens twice and is never set aside. */
async function healthy() {
    const path = getDatabasePath();
    const first = await openOnce();
    const sqlite = new Database(path);
    sqlite.exec(`INSERT INTO playlists (id, name, type, serverUrl, username, password)
        VALUES ('saved', 'Saved source', 'xtream', 'https://source.invalid',
                'synthetic-user', 'synthetic-password')`);
    sqlite.close();
    const second = await openOnce();
    return {
        first,
        second,
        playlists: values(path, 'SELECT id AS x FROM playlists'),
        setAsideFolders: setAsideFolders(path).length,
    };
}

/**
 * No one to ask (a bench): refused, not a byte of the base or its `-wal`
 * changes, and its row only in the `-wal` still reads.
 */
async function tooRecent() {
    const path = getDatabasePath();
    newerBase(path);
    const before = fileHashes(path);
    const walBytes = readFileSync(`${path}-wal`).length;
    const first = await openOnce();
    return {
        rejected: first.rejected,
        walHasFrames: walBytes > 0,
        changed: changedData(before, fileHashes(path)),
        rowStillThere: newerRow(path),
        setAsideFolders: setAsideFolders(path).length,
    };
}

/**
 * The same without its `-shm`: the base and its `-wal` stay as they were
 * (a `-shm` SQLite may build is its index of the `-wal`, never data).
 */
async function tooRecentNoShm() {
    const path = getDatabasePath();
    newerBase(path);
    unlinkSync(`${path}-shm`);
    const before = fileHashes(path);
    const first = await openOnce();
    return {
        rejected: first.rejected,
        changed: changedData(before, fileHashes(path)),
        rowStillThere: newerRow(path),
        setAsideFolders: setAsideFolders(path).length,
    };
}

/**
 * Refused, then opened again with `replaceTooRecent` (the choice « start from
 * a fresh base »): the newer base is set aside whole, a fresh one starts.
 */
async function tooRecentReplaced() {
    const path = getDatabasePath();
    newerBase(path);
    const refused = await openOnce();
    await initDatabase({ replaceTooRecent: true });
    const setAside = databaseSetAsideAtOpen();
    closeDatabase();
    assert(setAside, 'set aside');
    const kept = join(setAside.folder, basename(path));
    return {
        refused: refused.rejected !== null,
        reason: setAside.reason,
        folder: basename(setAside.folder),
        rowInTheKeptBase: values(kept, 'SELECT x FROM newer'),
        keptGeneration: generation(kept),
        freshGeneration: generation(path),
        freshHasPlaylists: tableNames(path).includes('playlists'),
        setAsideFolders: setAsideFolders(path).length,
    };
}

/**
 * The app asks (its handler): every call waits on the one question, nothing
 * written meanwhile; « start from a fresh base » answers them all.
 */
async function askedFresh() {
    const path = getDatabasePath();
    newerBase(path);
    const before = fileHashes(path);
    const asked: number[] = [];
    let answer: (choice: TooRecentDatabaseChoice) => void = () => undefined;
    setTooRecentDatabaseHandler((error) => {
        asked.push(error.generation);
        return new Promise((resolve) => {
            answer = resolve;
        });
    });
    const settled: string[] = [];
    const first = initDatabase().then((db) => {
        settled.push('first');
        return db;
    });
    const second = getDatabase().then((db) => {
        settled.push('second');
        return db;
    });
    await new Promise((next) => setTimeout(next, 50));
    const whileAsked = {
        asked: [...asked],
        settled: [...settled],
        changed: changedData(before, fileHashes(path)),
    };
    answer('start-fresh');
    const [a, b] = await Promise.all([first, second]);
    const setAside = databaseSetAsideAtOpen();
    closeDatabase();
    setTooRecentDatabaseHandler(null);
    return {
        whileAsked,
        asked,
        sameBase: a === b,
        reason: setAside?.reason ?? null,
        rowInTheKeptBase: setAside
            ? values(
                  join(setAside.folder, basename(path)),
                  'SELECT x FROM newer'
              )
            : null,
        freshGeneration: generation(path),
        setAsideFolders: setAsideFolders(path).length,
    };
}

/**
 * The app asks, Quit is chosen: refused, not a byte of the base or its
 * `-wal` changes, its row only in the `-wal` still reads.
 */
async function askedQuit() {
    const path = getDatabasePath();
    newerBase(path);
    const before = fileHashes(path);
    let asked = 0;
    setTooRecentDatabaseHandler(async () => {
        asked += 1;
        return 'quit';
    });
    const first = await openOnce();
    setTooRecentDatabaseHandler(null);
    return {
        asked,
        rejected: first.rejected,
        changed: changedData(before, fileHashes(path)),
        rowStillThere: newerRow(path),
        setAsideFolders: setAsideFolders(path).length,
    };
}

/** A fresh base is marked; a base from before 4-24 (0) is marked on open. */
async function marked() {
    const path = getDatabasePath();
    const fresh = await openOnce();
    const freshGeneration = generation(path);
    const sqlite = new Database(path);
    sqlite.pragma('user_version = 0');
    sqlite.close();
    const reopened = await openOnce();
    return {
        fresh,
        freshGeneration,
        reopened,
        generationAfter: generation(path),
        setAsideFolders: setAsideFolders(path).length,
    };
}

/**
 * 5-LANCEMENT-SCHEMA-REJOUE-F4: a whole base is left alone by the next start;
 * a trigger gone, another SQLite or app's mark, a step that failed: the setup
 * runs again. The listening's rows are tidied on every start: titles taken
 * back, an older row of an account back, the row of an account gone.
 */
async function whole() {
    const path = getDatabasePath();
    const change = (sql: string) => {
        const sqlite = new Database(path);
        sqlite.exec(sql);
        sqlite.close();
    };
    const triggers = () =>
        values(
            path,
            "SELECT name AS x FROM sqlite_schema WHERE type = 'trigger' AND name = 'heard_french_keep'"
        );
    const fresh = await openSetsSchemaUp();
    const second = await openSetsSchemaUp();

    const heard =
        '{"movie:7":{"f":true,"v":"french","n":"EN - Heat (1995)","t":1}}';
    change(
        `INSERT INTO heard_french_taken (playlist_id) VALUES ('back');
         INSERT INTO app_state (key, value) VALUES
             ('aurora:heard-french:back', '${heard}'),
             ('aurora:heard-french:gone', '${heard}');
         INSERT INTO playlists (id, name, type) VALUES ('back', 'Back', 'xtream')`
    );
    const withRows = await openSetsSchemaUp();
    const rowsTidied = {
        taken: values(path, 'SELECT playlist_id AS x FROM heard_french_taken'),
        moved: values(
            path,
            "SELECT playlist_id || ':' || xtream_id AS x FROM heard_french"
        ),
        shown: values(
            path,
            "SELECT key AS x FROM app_state WHERE key LIKE 'aurora:heard-french:%'"
        ),
    };

    change('DROP TRIGGER heard_french_keep');
    const withoutTrigger = await openSetsSchemaUp();
    const triggerBack = triggers();
    const afterTrigger = await openSetsSchemaUp();

    change('PRAGMA application_id = 12345');
    const otherMark = await openSetsSchemaUp();

    // The guide's backfill cannot write its mark: it warns, the app runs on.
    const backfill = 'migration:epg-program-source-url-backfill:v1';
    change(
        `DELETE FROM app_state WHERE key = '${backfill}';
         CREATE TRIGGER no_mark BEFORE INSERT ON app_state WHEN NEW.key = '${backfill}'
         BEGIN SELECT RAISE(ABORT, 'refused'); END`
    );
    const warn = console.warn;
    console.warn = () => undefined;
    const failed = await openSetsSchemaUp();
    const stillFailing = await openSetsSchemaUp();
    console.warn = warn;
    change('DROP TRIGGER no_mark');
    const mended = await openSetsSchemaUp();
    const afterMended = await openSetsSchemaUp();
    return {
        fresh,
        second,
        withRows,
        rowsTidied,
        withoutTrigger,
        triggerBack,
        afterTrigger,
        otherMark,
        failed,
        stillFailing,
        mended,
        afterMended,
        setAsideFolders: setAsideFolders(path).length,
    };
}

/**
 * The schema a fresh base gets — the tables the app creates later in the same
 * base (activity, favorites, history) included — as one fingerprint;
 * `changed`: the same with one column more, which must not match.
 */
async function fingerprint(withOneColumnMore: boolean) {
    const path = getDatabasePath();
    await openOnce();
    const sqlite = new Database(path);
    try {
        ensureActivitySchema(sqlite);
        ensureFavoriteSchema(sqlite);
        ensureHistorySchema(sqlite);
        if (withOneColumnMore) {
            sqlite.exec('ALTER TABLE playlists ADD COLUMN one_more TEXT');
        }
        return { fingerprint: schemaFingerprint(sqlite) };
    } finally {
        sqlite.close();
    }
}

const SCENARIOS: Record<string, () => unknown> = {
    unreadable,
    'wal-row': walRow,
    'migration-failed': migrationFailed,
    healthy,
    'too-recent': tooRecent,
    'too-recent-no-shm': tooRecentNoShm,
    'too-recent-replaced': tooRecentReplaced,
    'asked-fresh': askedFresh,
    'asked-quit': askedQuit,
    marked,
    whole,
    fingerprint: () => fingerprint(false),
    'fingerprint-one-column-more': () => fingerprint(true),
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
