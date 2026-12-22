import * as fs from 'node:fs';
import type Database from 'better-sqlite3';
import {
    isDatabaseDamageError,
    isTransientDatabaseError,
    removeDatabaseFiles,
    restoreSetAsideDatabase,
    setAsideDatabase,
    type SetAsideFileSystem,
} from './database-file-guard';
import { type DatabaseRebuild, rebuildDatabase } from './database-recovery';

/**
 * 4-24 c (idea 32, Hugo, 9 Dec 2026 at 20:32: « 32 oui »): a base damaged
 * while the app runs is checked at the next start, and rebuilt if it must.
 *
 * Who marks it: the main process, the only writer of the mark, when SQLite
 * says « damaged » to the database worker, to the guide's worker, or to the
 * weekly check (`quickCheckDatabase`). The main process's own connection has
 * no common wrapper (22 files call getDatabase()): what it sees and does not
 * say, the weekly check finds.
 *
 * Why at the next start: a base in use cannot be swapped. Why off the main
 * process: `PRAGMA quick_check` reads the whole file — 3 178 ms on Hugo's
 * 938 MB base (measure M4, 16 Dec 2026 at 00:51) — and the rebuild copies it
 * row by row: the database worker does both (DB_CHECK_MARKED_DATABASE), the
 * window stays alive.
 */

/** `databases/iptvnator.db.a-verifier`: French, as the app's folders. */
export const CHECK_MARK_SUFFIX = '.a-verifier';
/** The rebuild is written beside the base, renamed over it once whole. */
export const REBUILD_SUFFIX = '.reconstruction';

export type DatabaseDamageSource =
    'database-worker' | 'epg-worker' | 'weekly-check';

/** Never throws: a mark that will not write is said in the log. */
export function markDatabaseForCheck(
    filePath: string,
    source: DatabaseDamageSource,
    when = new Date()
): void {
    try {
        if (fs.existsSync(filePath + CHECK_MARK_SUFFIX)) return;
        fs.writeFileSync(
            filePath + CHECK_MARK_SUFFIX,
            JSON.stringify({ since: when.toISOString(), source })
        );
        console.error(
            '[DB] The base will be checked at the next start:',
            source
        );
    } catch (error) {
        console.error('[DB] The check mark could not be written:', error);
    }
}

export function isDatabaseMarkedForCheck(filePath: string): boolean {
    return fs.existsSync(filePath + CHECK_MARK_SUFFIX);
}

function clearCheckMark(filePath: string): void {
    try {
        fs.rmSync(filePath + CHECK_MARK_SUFFIX, { force: true });
    } catch (error) {
        console.error('[DB] The check mark stays:', error);
    }
}

/** `quick_check`: [] for a sound base, else its first problems. */
export function quickCheck(connection: Database.Database): string[] {
    try {
        const lines = connection
            .prepare('PRAGMA quick_check(10)')
            .pluck()
            .all() as string[];
        return lines.length === 1 && lines[0] === 'ok' ? [] : lines;
    } catch (error) {
        if (!isDatabaseDamageError(error)) throw error;
        return [error instanceof Error ? error.message : String(error)];
    }
}

export type OpenDatabaseFile = (
    file: string,
    options: { readonly?: boolean; fileMustExist?: boolean }
) => Database.Database;

/**
 * The weekly check, on a read-only connection of its own: never writes, and
 * reads one snapshot (no false alarm while the app writes in the WAL).
 */
export function quickCheckDatabase(
    filePath: string,
    open: OpenDatabaseFile
): string[] {
    const reader = open(filePath, { readonly: true, fileMustExist: true });
    try {
        return quickCheck(reader);
    } finally {
        reader.close();
    }
}

export type DatabaseCheckOutcome =
    | { state: 'unmarked' }
    | { state: 'sound' }
    | { state: 'rebuilt'; folder: string; rebuild: DatabaseRebuild }
    | { state: 'not-rebuilt'; error: string };

/**
 * At the start, before any connection opens the base: a marked base is
 * checked (read-only: a sound one stays byte for byte as it was — SQLite may
 * leave an empty `-wal` and its `-shm`, which the next open takes up — and
 * its mark goes). A damaged one is rebuilt into `iptvnator.db.reconstruction`; once
 * whole, the damaged base and its `-wal`/`-shm` go to `base-abimee-<date>`
 * and the rebuild takes its name.
 *
 * Better than the old Aurora, which set the base aside first: until the
 * rebuild is whole, nothing moves — a start cut short (power, a kill) finds
 * the base and its mark as they were, and tries again. Whatever fails leaves
 * the base where it is, its mark kept: the open goes on as before (4-24 a
 * sets an unreadable base aside).
 */
export function checkMarkedDatabase(
    filePath: string,
    open: OpenDatabaseFile,
    isCatalogue: (table: string) => boolean,
    when = new Date(),
    /** A test's file system for the set-aside (a file that will not move). */
    io?: SetAsideFileSystem
): DatabaseCheckOutcome {
    if (!isDatabaseMarkedForCheck(filePath)) return { state: 'unmarked' };
    if (!fs.existsSync(filePath)) {
        // Nothing to check: a fresh base starts.
        clearCheckMark(filePath);
        return { state: 'sound' };
    }
    const rebuildPath = filePath + REBUILD_SUFFIX;
    let reader: Database.Database | undefined;
    try {
        reader = open(filePath, { readonly: true, fileMustExist: true });
        let problems: string[];
        try {
            problems = quickCheck(reader);
        } catch (error) {
            // A read-only open SQLite refuses for a passing reason (a `-shm`
            // it may not create): read again read-write, as 4-24 b does —
            // quick_check writes nothing.
            if (!isTransientDatabaseError(error)) throw error;
            reader.close();
            reader = open(filePath, { fileMustExist: true });
            problems = quickCheck(reader);
        }
        if (!problems.length) {
            reader.close();
            reader = undefined;
            clearCheckMark(filePath);
            return { state: 'sound' };
        }
        console.error('[DB] The base is damaged:', problems.slice(0, 3));

        // A rebuild an earlier start left half done.
        removeDatabaseFiles(rebuildPath);
        const target = open(rebuildPath, {});
        let rebuild: DatabaseRebuild;
        try {
            rebuild = rebuildDatabase(reader, target, isCatalogue);
        } finally {
            target.close();
        }
        reader.close();
        reader = undefined;

        const folder = setAsideDatabase(filePath, 'damaged', when, io);
        if (!folder) {
            removeDatabaseFiles(rebuildPath);
            return {
                state: 'not-rebuilt',
                error: 'the base could not be set aside',
            };
        }
        try {
            fs.renameSync(rebuildPath, filePath);
        } catch (error) {
            restoreSetAsideDatabase(folder, filePath);
            removeDatabaseFiles(rebuildPath);
            throw error;
        }
        clearCheckMark(filePath);
        return { state: 'rebuilt', folder, rebuild };
    } catch (error) {
        console.error(
            '[DB] The base was not rebuilt; it opens as it is:',
            error
        );
        try {
            reader?.close();
        } catch {
            /* already closed */
        }
        removeDatabaseFiles(rebuildPath);
        return {
            state: 'not-rebuilt',
            error: error instanceof Error ? error.message : String(error),
        };
    }
}

export type DatabaseCheckBeforeOpen = (filePath: string) => Promise<void>;

let checkBeforeOpen: DatabaseCheckBeforeOpen | null = null;

/**
 * The app's check of a marked base (the Electron main process asks the
 * database worker); `null` removes it. `initDatabase` waits for it before it
 * opens the base read-write: every caller waits with it. Without one (a test,
 * a bench), nothing is checked.
 */
export function setDatabaseCheckBeforeOpen(
    next: DatabaseCheckBeforeOpen | null
): void {
    checkBeforeOpen = next;
}

export function databaseCheckBeforeOpen(): DatabaseCheckBeforeOpen | null {
    return checkBeforeOpen;
}
