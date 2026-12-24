import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import { basename, dirname, join } from 'node:path';
import Database from 'better-sqlite3';
import { sql } from 'drizzle-orm';
import { ensureActivitySchema } from '../activity-sync/activity-schema';
import {
    closeDatabase,
    databaseSetAsideAtOpen,
    getDatabasePath,
    initDatabase,
} from '../connection';
import { setAsideFolderName } from '../database-file-guard';
import { ensureFavoriteSchema } from '../favorites-sync/favorites-schema';
import { ensureHistorySchema } from '../history-sync/history-sqlite';
import {
    CATALOGUE_TABLES,
    copyBeforeUpdate,
    isCatalogueTable,
    listUpdateCopies,
    OWN_TABLES,
    restoreFromUpdateCopy,
    UPDATE_COPY_PREFIX,
} from '../database-update-copy';
import {
    SCHEMA_GENERATION,
    setTooRecentDatabaseHandler,
} from '../schema-generation';
import {
    generation,
    newerBase,
    tableNames,
    values,
} from './database-scenario-files';

/**
 * 4-24 d: one scenario per process, run by database-update-copy.spec.ts in
 * Electron as plain node. Prints what it saw, as JSON.
 */

const COPY_NAME = /^avant-mise-a-jour-[\d_-]+\.db$/;
const copiesIn = (folder: string) =>
    fs
        .readdirSync(folder)
        .filter((name) => COPY_NAME.test(name))
        .sort();

/**
 * A base of generation 0 (every file before 4-24 b), with rows of his and of
 * the catalogue: his recently viewed names content 1, not content 2.
 */
async function generationZeroBase(
    path: string,
    withRows = true
): Promise<void> {
    await initDatabase();
    closeDatabase();
    const sqlite = new Database(path);
    if (withRows) {
        sqlite.exec(
            "INSERT INTO playlists (id, name, type) VALUES ('p1', 'Compte 1', 'xtream')"
        );
        sqlite.exec(
            "INSERT INTO categories (id, playlist_id, name, type, xtream_id) VALUES (1, 'p1', 'Films', 'movies', 1), (2, 'p1', 'Séries', 'series', 2)"
        );
        sqlite.exec(
            "INSERT INTO content (id, category_id, title, xtream_id, type) VALUES (1, 1, 'Alien', 101, 'movie'), (2, 2, 'Dark', 202, 'series')"
        );
        sqlite.exec(
            "INSERT INTO recently_viewed (content_id, playlist_id, viewed_at) VALUES (1, 'p1', '2026-12-01 10:00:00')"
        );
        // Both catalogs imported, and a mark of his own.
        sqlite.exec(
            "INSERT INTO app_state (key, value) VALUES ('xtream-import-status:p1:movie', 'completed'), ('xtream-import-status:p1:series', 'completed'), ('his-own-mark', '42')"
        );
    }
    sqlite.pragma('user_version = 0');
    sqlite.pragma('wal_checkpoint(TRUNCATE)');
    sqlite.close();
}

/** Generation 0 opened: his tables copied first, the catalogue left out. */
async function updateCopy() {
    const path = getDatabasePath();
    const folder = dirname(path);
    await generationZeroBase(path);
    const outbox = values(path, 'SELECT count(*) AS x FROM backup_outbox')[0];
    await initDatabase();
    closeDatabase();
    const copies = copiesIn(folder);
    assert.equal(copies.length, 1, copies.join());
    const copy = join(folder, copies[0]);
    const catalogueInCopy = tableNames(copy).filter(
        (name) => isCatalogueTable(name) && !name.startsWith('sqlite_')
    );
    await initDatabase();
    closeDatabase();
    return {
        catalogueInCopy,
        contentInCopy: values(copy, 'SELECT id AS x FROM content'),
        categoriesInCopy: values(copy, 'SELECT id AS x FROM categories'),
        recentInCopy: values(
            copy,
            'SELECT content_id AS x FROM recently_viewed'
        ),
        playlistsInCopy: values(copy, 'SELECT id AS x FROM playlists'),
        outboxInCopy:
            values(copy, 'SELECT count(*) AS x FROM backup_outbox')[0] ===
            outbox,
        copyGeneration: generation(copy),
        baseGeneration: generation(path),
        partial: fs
            .readdirSync(folder)
            .filter((name) => name.endsWith('.partielle')),
        afterSecondOpen: copiesIn(folder).length,
        listed: listUpdateCopies(path).map((entry) => entry.generation),
    };
}

/** Two copies kept, the newest; a copy an earlier start cut off goes. */
async function updateCopyKept() {
    const path = getDatabasePath();
    const folder = dirname(path);
    await generationZeroBase(path);
    for (const day of ['01', '02', '03']) {
        fs.writeFileSync(
            join(folder, `avant-mise-a-jour-2026-01-${day}_10-00-00.db`),
            ''
        );
    }
    fs.writeFileSync(
        join(folder, 'avant-mise-a-jour-2026-01-04_10-00-00.db.partielle'),
        ''
    );
    await initDatabase();
    closeDatabase();
    const left = copiesIn(folder);
    return {
        kept: left.length,
        oldestKept: left[0],
        partial: fs
            .readdirSync(folder)
            .filter((name) => name.endsWith('.partielle')),
    };
}

/** Nothing of his yet: no copy, and the two kept stay. */
async function updateCopyEmpty() {
    const path = getDatabasePath();
    const folder = dirname(path);
    await generationZeroBase(path, false);
    for (const day of ['01', '02']) {
        fs.writeFileSync(
            join(folder, `avant-mise-a-jour-2026-01-${day}_10-00-00.db`),
            ''
        );
    }
    // What a fresh base holds in his tables, besides the migrations' marks
    // and the outbox: a row here would be his, and make a copy.
    const hisRows = [...OWN_TABLES].filter(
        (table) =>
            table !== 'backup_outbox' &&
            tableNames(path).includes(table) &&
            values(
                path,
                `SELECT count(*) AS x FROM "${table}"${
                    table === 'app_state'
                        ? " WHERE key NOT LIKE 'migration:%'"
                        : ''
                }`
            )[0] !== 0
    );
    await initDatabase();
    closeDatabase();
    return {
        hisRows,
        copies: copiesIn(folder),
        baseGeneration: generation(path),
    };
}

/** The copy will not write: no copy, nothing left, said in the log. */
async function updateCopyFails() {
    const path = getDatabasePath();
    const folder = dirname(path);
    await generationZeroBase(path);
    const when = new Date(2026, 11, 16, 2, 22, 0);
    fs.mkdirSync(
        join(folder, 'avant-mise-a-jour-2026-12-16_02-22-00.db.partielle')
    );
    const made = copyBeforeUpdate(path, 0, when);
    return { made, copies: copiesIn(folder) };
}

const IMPORT_MARKS =
    "SELECT key AS x FROM app_state WHERE key LIKE 'xtream-import-status:%'";
const HIS_MARK = "SELECT value AS x FROM app_state WHERE key = 'his-own-mark'";

/**
 * « Reprendre tes données du … »: his rows back into a fresh base; the
 * triggers' marks taken back, the copy's own mark as it was.
 */
async function restore() {
    const path = getDatabasePath();
    const folder = dirname(path);
    await generationZeroBase(path);
    // The oldest change already sent (Firebase has it): no mark for it in the
    // copy — the triggers' mark for its row coming back must not stay.
    const sent = new Database(path);
    sent.exec(
        'DELETE FROM backup_outbox WHERE seq = (SELECT min(seq) FROM backup_outbox)'
    );
    sent.close();
    const pending = values(
        path,
        "SELECT seq || ':' || changed_at AS x FROM backup_outbox ORDER BY seq"
    );
    await initDatabase();
    closeDatabase();
    const copy = join(folder, copiesIn(folder)[0]);
    for (const suffix of ['', '-wal', '-shm'])
        fs.rmSync(path + suffix, { force: true });
    await initDatabase();
    closeDatabase();
    const fresh = new Database(path);
    restoreFromUpdateCopy(fresh, copy);
    fresh.close();
    return {
        // The next start runs the data migrations on the rows put back.
        wholeMark: values(
            path,
            'SELECT application_id AS x FROM pragma_application_id'
        ),
        playlists: values(path, 'SELECT id AS x FROM playlists'),
        recent: values(path, 'SELECT content_id AS x FROM recently_viewed'),
        content: values(path, 'SELECT id AS x FROM content'),
        importMarksInTheCopy: values(copy, IMPORT_MARKS).length,
        importMarks: values(path, IMPORT_MARKS),
        hisMark: values(path, HIS_MARK),
        outboxAsInTheCopy:
            JSON.stringify(
                values(
                    path,
                    "SELECT seq || ':' || changed_at AS x FROM backup_outbox ORDER BY seq"
                )
            ) === JSON.stringify(pending),
        pendingMarks: pending.length > 0,
    };
}

/**
 * The whole way: a base of a newer Aurora, and the copy it took of his data
 * before its update (here, of generation 0) → the question offers it, «
 * Reprendre » sets the newer base aside and takes the copy back.
 */
async function askedRestore(unreadableCopy = false) {
    const path = getDatabasePath();
    const folder = dirname(path);
    await generationZeroBase(path);
    await initDatabase();
    closeDatabase();
    const copy = copiesIn(folder)[0];
    for (const suffix of ['', '-wal', '-shm'])
        fs.rmSync(path + suffix, { force: true });
    newerBase(path);
    const offered: unknown[] = [];
    setTooRecentDatabaseHandler(async (error) => {
        offered.push(
            error.restorableCopy
                ? basename(error.restorableCopy.path) === copy
                : null
        );
        if (unreadableCopy)
            fs.writeFileSync(join(folder, copy), 'no base at all'.repeat(400));
        return 'restore-copy';
    });
    const db = await initDatabase();
    const setAside = databaseSetAsideAtOpen();
    const keys = db.get<{ foreign_keys: number }>(
        sql.raw('PRAGMA foreign_keys')
    );
    closeDatabase();
    setTooRecentDatabaseHandler(null);
    return {
        offered,
        reason: setAside?.reason ?? null,
        // The moment in the copy's name: the box says its day.
        restoredFromTheCopy: setAside?.restoredFrom
            ? setAsideFolderName(UPDATE_COPY_PREFIX, setAside.restoredFrom) +
                  '.db' ===
              copy
            : null,
        foreignKeys: keys.foreign_keys,
        playlists: values(path, 'SELECT id AS x FROM playlists'),
        recent: values(path, 'SELECT content_id AS x FROM recently_viewed'),
        baseGeneration: generation(path),
        newerKept: setAside
            ? values(
                  join(setAside.folder, basename(path)),
                  'SELECT x FROM newer'
              )
            : null,
    };
}

/** A copy of a generation this version does not know is never offered. */
async function newerCopyNotOffered() {
    const path = getDatabasePath();
    const folder = dirname(path);
    await initDatabase();
    closeDatabase();
    const newerCopy = new Database(
        join(folder, 'avant-mise-a-jour-2026-12-01_10-00-00.db')
    );
    newerCopy.exec('CREATE TABLE playlists (id TEXT)');
    newerCopy.pragma(`user_version = ${SCHEMA_GENERATION + 1}`);
    newerCopy.close();
    for (const suffix of ['', '-wal', '-shm'])
        fs.rmSync(path + suffix, { force: true });
    newerBase(path);
    const offered: unknown[] = [];
    setTooRecentDatabaseHandler(async (error) => {
        offered.push(error.restorableCopy);
        return 'quit';
    });
    let rejected = false;
    try {
        await initDatabase();
    } catch {
        rejected = true;
    }
    setTooRecentDatabaseHandler(null);
    return { offered, rejected };
}

/** The guard: each table of a fresh base is classified, once. */
async function classified() {
    const path = getDatabasePath();
    await initDatabase();
    closeDatabase();
    const sqlite = new Database(path);
    try {
        ensureActivitySchema(sqlite);
        ensureFavoriteSchema(sqlite);
        ensureHistorySchema(sqlite);
    } finally {
        sqlite.close();
    }
    const tables = tableNames(path);
    return {
        unclassified: tables.filter(
            (name) => !isCatalogueTable(name) && !OWN_TABLES.has(name)
        ),
        inBoth: [...OWN_TABLES].filter((name) => CATALOGUE_TABLES.has(name)),
        listedButAbsent: [...OWN_TABLES, ...CATALOGUE_TABLES].filter(
            (name) => !tables.includes(name)
        ),
    };
}

const SCENARIOS: Record<string, () => Promise<unknown>> = {
    'update-copy': updateCopy,
    'update-copy-kept': updateCopyKept,
    'update-copy-empty': updateCopyEmpty,
    'update-copy-fails': updateCopyFails,
    restore,
    'asked-restore': () => askedRestore(),
    'asked-restore-unreadable': () => askedRestore(true),
    'newer-copy-not-offered': newerCopyNotOffered,
    classified,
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
