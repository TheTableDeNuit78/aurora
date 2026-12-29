import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import Database from 'better-sqlite3';
import {
    closeDatabase,
    databaseSetAsideAtOpen,
    initDatabase,
} from '../connection';
import { setDatabaseConnectionObserver } from '../connection-observer';
import { SCHEMA_GENERATION } from '../schema-generation';

/**
 * 4-24: what database-open-guard-scenarios.ts reads on disk — the base, its
 * journal files, the folders a base is set aside in — and the bases it
 * starts from.
 */

export const JOURNAL_SUFFIXES = ['', '-wal', '-shm'] as const;

export function setAsideFolders(path: string): string[] {
    return readdirSync(dirname(path))
        .filter((name) => name.startsWith('base-'))
        .sort();
}

export function tableNames(file: string): string[] {
    const sqlite = new Database(file);
    try {
        return (
            sqlite
                .prepare(
                    "SELECT name FROM sqlite_schema WHERE type = 'table' ORDER BY name"
                )
                .all() as { name: string }[]
        ).map(({ name }) => name);
    } finally {
        sqlite.close();
    }
}

export function columnNames(file: string, table: string): string[] {
    const sqlite = new Database(file);
    try {
        return (
            sqlite.pragma(`table_info(${table})`) as { name: string }[]
        ).map(({ name }) => name);
    } finally {
        sqlite.close();
    }
}

export function values(file: string, query: string): unknown[] {
    const sqlite = new Database(file);
    try {
        return (sqlite.prepare(query).all() as { x: unknown }[]).map(
            ({ x }) => x
        );
    } finally {
        sqlite.close();
    }
}

/** One open: true when it made or changed the schema again. */
export async function openSetsSchemaUp(): Promise<boolean> {
    const made: string[] = [];
    setDatabaseConnectionObserver((connection) => {
        const note = (sql: string) => {
            if (/^\s*(CREATE|ALTER|DROP)\b/i.test(sql)) made.push(sql);
        };
        const { exec, prepare } = connection;
        connection.exec = (sql) => {
            note(sql);
            return exec.call(connection, sql);
        };
        connection.prepare = ((sql: string) => {
            note(sql);
            return prepare.call(connection, sql);
        }) as typeof connection.prepare;
    });
    try {
        await initDatabase();
        return made.length > 0;
    } finally {
        closeDatabase();
        setDatabaseConnectionObserver(null);
    }
}

/** The base's `user_version`: its schema generation (4-24 b). */
export function generation(file: string): unknown {
    return values(file, 'SELECT user_version AS x FROM pragma_user_version')[0];
}

/** Each file's sha256 as it is on disk (`null`: not there). */
export function fileHashes(path: string): (string | null)[] {
    return JOURNAL_SUFFIXES.map((suffix) =>
        existsSync(path + suffix)
            ? createHash('sha256')
                  .update(readFileSync(path + suffix))
                  .digest('hex')
            : null
    );
}

/** Which of the base, its `-wal` and its `-shm` changed. */
export function changedFiles(
    before: (string | null)[],
    after: (string | null)[]
): string[] {
    return JOURNAL_SUFFIXES.filter((_, i) => before[i] !== after[i]).map(
        (suffix) => suffix || '.db'
    );
}

/**
 * Which of the base and its `-wal` changed — its data. The `-shm` is left
 * out: SQLite writes in it on every read of a base in WAL mode, a read-only
 * one too (seen: the refused base's `-shm` changed, its `.db` and `-wal`
 * not); it is its index of the `-wal`, never data. newerRow() proves nothing
 * was lost: the row only in the `-wal` still reads after.
 */
export function changedData(
    before: (string | null)[],
    after: (string | null)[]
): string[] {
    return changedFiles(before, after).filter((file) => file !== '-shm');
}

/** The newer base's rows, read by a read-only connection (no checkpoint). */
export function newerRow(path: string): unknown[] {
    const sqlite = new Database(path, { readonly: true, fileMustExist: true });
    try {
        return (
            sqlite.prepare('SELECT x FROM newer').all() as { x: unknown }[]
        ).map(({ x }) => x);
    } finally {
        sqlite.close();
    }
}

/**
 * 4-24 b: a base a newer Aurora left — generation SCHEMA_GENERATION + 1, its
 * last row only in the `-wal` (the connection that wrote it was still open),
 * as a crash or the newer app still running leaves it.
 */
export function newerBase(path: string): void {
    const writer = join(dirname(path), 'newer-writer.db');
    const sqlite = new Database(writer);
    sqlite.pragma('journal_mode = WAL');
    sqlite.pragma('wal_autocheckpoint = 0');
    sqlite.exec('CREATE TABLE newer (x TEXT)');
    sqlite.pragma(`user_version = ${SCHEMA_GENERATION + 1}`);
    sqlite.pragma('wal_checkpoint(TRUNCATE)');
    sqlite.prepare('INSERT INTO newer (x) VALUES (?)').run('only-in-the-wal');
    for (const suffix of JOURNAL_SUFFIXES) {
        writeFileSync(path + suffix, readFileSync(writer + suffix));
    }
    sqlite.close();
}

/** initDatabase, then where it set the base aside; or why it rejected. */
export async function openOnce(): Promise<{
    rejected: string | null;
    setAside: ReturnType<typeof databaseSetAsideAtOpen>;
}> {
    try {
        await initDatabase();
    } catch (error) {
        return {
            rejected: error instanceof Error ? error.message : String(error),
            setAside: null,
        };
    }
    const setAside = databaseSetAsideAtOpen();
    closeDatabase();
    return { rejected: null, setAside };
}
