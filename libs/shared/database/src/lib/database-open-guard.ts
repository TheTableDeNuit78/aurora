import { existsSync } from 'node:fs';
import type Database from 'better-sqlite3';
import {
    DatabaseNotKeptError,
    type DatabaseSetAside,
    type DatabaseSetAsideReason,
    isDatabaseDamageError,
    isTransientDatabaseError,
    removeDatabaseFiles,
    restoreSetAsideDatabase,
    setAsideDatabase,
} from './database-file-guard';
import {
    DatabaseTooRecentError,
    isTooRecentGeneration,
    SCHEMA_GENERATION,
} from './schema-generation';

export interface GuardedDatabaseOpen {
    filePath: string;
    /** Opens a read-write connection, its busy timeout set (no write). */
    open: () => Database.Database;
    /**
     * 4-24 b: opens the existing file read-only, its busy timeout set — it
     * never writes, and its close never folds the `-wal` into the file.
     */
    peek: () => Database.Database;
    /** The connection's pragmas (WAL and the rest): the first writes. */
    configure: (connection: Database.Database) => void;
    /** Creates the tables and runs the migrations; `null` skips them. */
    setUpSchema: ((connection: Database.Database) => void) | null;
    /**
     * 4-24 b: the base of a newer Aurora is set aside (`base-plus-recente`)
     * and a fresh one starts — only when the user chose it.
     */
    replaceTooRecent?: boolean;
    /**
     * 4-24 d: called before the update writes to an existing base of an
     * older generation, no connection open on it; never throws
     * (database-update-copy.ts).
     */
    copyBeforeUpdate?: (generation: number) => void;
}

export interface GuardedDatabase {
    connection: Database.Database;
    /** Where this open set the base aside, or `null`. */
    setAside: DatabaseSetAside | null;
}

/**
 * The header, then the schema: SQLite reads neither when it opens a file, so
 * a damaged one only fails at its first statement — before 4-24, the WAL
 * pragma, which left the startup's promise rejected for good. Read before
 * anything writes; returns `user_version`.
 */
export function readDatabaseHeader(connection: Database.Database): number {
    const version = connection.pragma('user_version', {
        simple: true,
    }) as number;
    connection.prepare('SELECT count(*) FROM sqlite_schema').get();
    return version;
}

/**
 * 4-24 (idea 32): opens the app's base without ever losing it.
 *
 * - Unreadable (SQLite calls it damaged, or no database): set aside in
 *   `base-illisible-<date>`, then a fresh base.
 * - Written by a newer Aurora (`user_version` above SCHEMA_GENERATION, read
 *   read-only: not a byte of the file or its `-wal` changes; only SQLite's
 *   `-shm`, its index of the `-wal`, never data):
 *   `DatabaseTooRecentError`; with `replaceTooRecent`, set aside in
 *   `base-plus-recente-<date>`, then a fresh base.
 * - Its schema will not set up (a migration throws on it): closed first — its
 *   journal folds back into the file, so the set-aside copy is whole — then
 *   set aside in `base-migration-ratee-<date>`, and a fresh base.
 * - A fresh base that fails too means the code fails, not the base: the fresh
 *   one goes, the set-aside base comes back as it was, and the error rises.
 * - A busy, locked, read-only or full base is never set aside: the error
 *   rises as before (`isTransientDatabaseError`).
 *
 * Throws `DatabaseNotKeptError` when a base to replace could not be kept.
 */
export function openGuardedDatabase(
    request: GuardedDatabaseOpen
): GuardedDatabase {
    const { filePath, open, configure, setUpSchema } = request;
    let setAside: DatabaseSetAside | null = null;
    const replace = (reason: DatabaseSetAsideReason): Database.Database => {
        const folder = setAsideDatabase(filePath, reason);
        if (!folder) throw new DatabaseNotKeptError(filePath, reason);
        setAside = { reason, folder };
        return open();
    };

    let connection: Database.Database | undefined;
    try {
        const read = readGenerationBeforeWriting(request);
        connection = read.connection;
        if (isTooRecentGeneration(read.generation)) {
            closeQuietly(connection);
            connection = undefined;
            if (!request.replaceTooRecent) {
                throw new DatabaseTooRecentError(filePath, read.generation);
            }
            console.error(
                '[DB] The database is of a newer generation; set aside:',
                read.generation
            );
            connection = replace('too-recent');
        } else {
            if (
                read.existed &&
                setUpSchema &&
                request.copyBeforeUpdate &&
                read.generation < SCHEMA_GENERATION
            ) {
                // 4-24 d: his tables copied before the update writes — no
                // connection open while it reads the file.
                closeQuietly(connection);
                connection = undefined;
                request.copyBeforeUpdate(read.generation);
            }
            if (!connection) connection = open();
        }
    } catch (error) {
        closeQuietly(connection);
        // DatabaseTooRecentError and DatabaseNotKeptError rise as they are.
        if (!isDatabaseDamageError(error)) throw error;
        console.error('[DB] The database is unreadable; set aside:', error);
        connection = replace('unreadable');
    }
    configure(connection);
    if (!setUpSchema) return { connection, setAside };

    try {
        setUpSchema(connection);
        return { connection, setAside };
    } catch (error) {
        closeQuietly(connection);
        if (setAside || isTransientDatabaseError(error)) {
            undoSetAside(setAside, filePath);
            throw error;
        }
        console.error('[DB] The schema setup failed; set aside:', error);
    }

    const fresh = replace('migration-failed');
    try {
        configure(fresh);
        setUpSchema(fresh);
        return { connection: fresh, setAside };
    } catch (error) {
        closeQuietly(fresh);
        undoSetAside(setAside, filePath);
        throw error;
    }
}

/**
 * 4-24 b: the file's generation, read before anything writes. No file: a
 * fresh base, generation 0. Read-only first — the last read-write connection
 * to close folds the `-wal` into the file, a read-only one never does, so a
 * base of a newer Aurora and its `-wal` stay byte for byte as they were
 * (SQLite still writes its `-shm`, the `-wal`'s index: no data, a read-only
 * read included — seen in database-open-guard.spec.ts). A read-only open
 * that SQLite refuses for a passing reason (a `-shm` it may not create) is
 * read again read-write, that connection kept for the open. A damaged file
 * throws (it is set aside by the caller).
 */
function readGenerationBeforeWriting(request: GuardedDatabaseOpen): {
    generation: number;
    /** The file was there before this open (4-24 d: a base to copy). */
    existed: boolean;
    connection?: Database.Database;
} {
    if (!existsSync(request.filePath)) return { generation: 0, existed: false };
    let reader: Database.Database | undefined;
    try {
        reader = request.peek();
        return { generation: readDatabaseHeader(reader), existed: true };
    } catch (error) {
        if (!isTransientDatabaseError(error)) throw error;
    } finally {
        closeQuietly(reader);
    }
    const connection = request.open();
    try {
        return {
            generation: readDatabaseHeader(connection),
            existed: true,
            connection,
        };
    } catch (error) {
        closeQuietly(connection);
        throw error;
    }
}

/** A fresh base failed: it goes, and the set-aside base comes back. */
function undoSetAside(
    setAside: DatabaseSetAside | null,
    filePath: string
): void {
    if (!setAside) return;
    removeDatabaseFiles(filePath);
    restoreSetAsideDatabase(setAside.folder, filePath);
}

function closeQuietly(connection: Database.Database | undefined): void {
    try {
        connection?.close();
    } catch {
        /* already closed, or never opened */
    }
}
