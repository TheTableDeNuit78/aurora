import * as fs from 'node:fs';
import { basename, dirname, join } from 'node:path';

/**
 * 4-24 (idea 32, Hugo, 9 Dec 2026 at 20:32: « 32 oui »): a base that cannot
 * be used is never lost. IPTVnator opened the file and stopped at the first
 * error — the startup's promise rejected for good, and every screen stayed
 * empty. The old Aurora set such a base aside, then started from a fresh one
 * (`mettreDeCote`, D144); this does it better on three points:
 *
 * - it MOVES the files (a rename on the same disk: instant, no free space
 *   needed) instead of copying 938 MB and deleting them, and copies only
 *   when the rename is refused;
 * - only a base SQLite calls damaged is set aside: a busy, locked, read-only
 *   or full disk leaves the base where it is (`isTransientDatabaseError`) —
 *   the old app set aside on any error, a healthy base included;
 * - a file that will not leave puts the moved ones back: a `-wal` left beside
 *   a fresh base would be replayed into it.
 */

/**
 * `too-recent` (4-24 b): written by a newer Aurora, set aside on request.
 * `damaged` (4-24 c): rebuilt at the start, the damaged base kept as it was.
 */
export type DatabaseSetAsideReason =
    'unreadable' | 'migration-failed' | 'too-recent' | 'damaged';

export interface DatabaseSetAside {
    reason: DatabaseSetAsideReason;
    /** The dated folder holding the base, its `-wal` and `-shm`. */
    folder: string;
    /** 4-24 d: his data came back from the copy taken then. */
    restoredFrom?: Date;
}

/** The folder's name before its date: French, as the app speaks it. */
export const SET_ASIDE_PREFIX: Record<DatabaseSetAsideReason, string> = {
    unreadable: 'base-illisible',
    'migration-failed': 'base-migration-ratee',
    'too-recent': 'base-plus-recente',
    damaged: 'base-abimee',
};

/**
 * The base had to be replaced and could not be set aside (a full disk, a file
 * another program holds): it stays where it was, untouched, and the app does
 * not start on a fresh one over it.
 */
export class DatabaseNotKeptError extends Error {
    constructor(
        readonly path: string,
        readonly reason: DatabaseSetAsideReason
    ) {
        super(
            `The database could not be set aside; it stays as it was, in ${path}.`
        );
        this.name = 'DatabaseNotKeptError';
    }
}

/**
 * The base and its journal files. SQLite finds a base's journal by its exact
 * name (« The journal files have the same name as the original database file
 * with the addition of -journal or -wal suffix », sqlite.org/howtocorrupt.html),
 * so they keep their names in the folder: a renamed `-wal` loses the last
 * writes — the old app's own mistake, fixed twice (D144).
 */
const DATABASE_FILE_SUFFIXES = ['', '-wal', '-shm'] as const;

/** The file system calls the set-aside makes (a test hands its own). */
export interface SetAsideFileSystem {
    existsSync(path: string): boolean;
    mkdirSync(path: string, options: { recursive: true }): unknown;
    renameSync(from: string, to: string): void;
    copyFileSync(from: string, to: string): void;
    rmSync(path: string, options: { force: true }): void;
    rmdirSync(path: string): void;
}

const NODE_FILE_SYSTEM: SetAsideFileSystem = fs;

/** `base-illisible-2026-12-16_00-14-05`: sorted by name, sorted by date. */
export function setAsideFolderName(prefix: string, when: Date): string {
    const two = (value: number) => String(value).padStart(2, '0');
    return (
        `${prefix}-${when.getFullYear()}-${two(when.getMonth() + 1)}-` +
        `${two(when.getDate())}_${two(when.getHours())}-` +
        `${two(when.getMinutes())}-${two(when.getSeconds())}`
    );
}

/**
 * SQLite says the file is damaged or is no database: SQLITE_CORRUPT and its
 * variants, SQLITE_NOTADB (better-sqlite3 puts the code on the error), or
 * their texts for an error that crossed a thread without its properties.
 */
export function isDatabaseDamageError(error: unknown): boolean {
    const code = (error as { code?: unknown } | null)?.code;
    if (typeof code === 'string') {
        return code.startsWith('SQLITE_CORRUPT') || code === 'SQLITE_NOTADB';
    }
    const message = error instanceof Error ? error.message : String(error);
    return /database disk image is malformed|file is not a database/i.test(
        message
    );
}

/**
 * An error that says nothing about the base itself: another connection holds
 * it, the disk is full or read-only, the file will not open. Such a base is
 * never set aside — it is most likely whole. By its text when it has no code,
 * as above: the phone's app gives nothing else (4.17).
 */
export function isTransientDatabaseError(error: unknown): boolean {
    const code = (error as { code?: unknown } | null)?.code;
    if (typeof code === 'string') {
        return /^SQLITE_(BUSY|LOCKED|IOERR|FULL|CANTOPEN|PERM|READONLY|NOMEM|INTERRUPT|PROTOCOL|AUTH)/.test(
            code
        );
    }
    const message = error instanceof Error ? error.message : String(error);
    return /database (table )?is locked|disk I\/O error|database or disk is full|unable to open database file|attempt to write a readonly database|out of memory/i.test(
        message
    );
}

/**
 * Moves the base and its journal files into a dated folder beside it. Each
 * file is renamed, or else copied then removed; one that will not leave
 * brings the moved ones back, and the empty folder goes (never a folder that
 * still holds something). Returns the folder, or `null` when the base could
 * not be kept: it then stays as it was.
 */
export function setAsideDatabase(
    filePath: string,
    reason: DatabaseSetAsideReason,
    when = new Date(),
    io: SetAsideFileSystem = NODE_FILE_SYSTEM
): string | null {
    const first = join(
        dirname(filePath),
        setAsideFolderName(SET_ASIDE_PREFIX[reason], when)
    );
    let folder = first;
    for (let n = 2; io.existsSync(folder); n++) folder = `${first}-${n}`;
    try {
        io.mkdirSync(folder, { recursive: true });
    } catch {
        return null;
    }
    const moved: Array<[from: string, to: string]> = [];
    for (const suffix of DATABASE_FILE_SUFFIXES) {
        const from = filePath + suffix;
        if (!io.existsSync(from)) continue;
        const to = join(folder, basename(filePath) + suffix);
        if (moveFile(from, to, io)) {
            moved.push([from, to]);
            continue;
        }
        for (const [back, there] of moved.reverse()) moveFile(there, back, io);
        removeEmptyFolder(folder, io);
        return null;
    }
    return folder;
}

/**
 * Puts a set-aside base back where it was (a fresh base failed too: the code
 * failed, not the base). Whatever will not go back stays in the folder.
 */
export function restoreSetAsideDatabase(
    folder: string,
    filePath: string,
    io: SetAsideFileSystem = NODE_FILE_SYSTEM
): boolean {
    let whole = true;
    for (const suffix of DATABASE_FILE_SUFFIXES) {
        const there = join(folder, basename(filePath) + suffix);
        if (!io.existsSync(there)) continue;
        if (!moveFile(there, filePath + suffix, io)) whole = false;
    }
    if (whole) removeEmptyFolder(folder, io);
    return whole;
}

/** Removes the base and its journal files (a fresh base that failed). */
export function removeDatabaseFiles(
    filePath: string,
    io: SetAsideFileSystem = NODE_FILE_SYSTEM
): void {
    for (const suffix of DATABASE_FILE_SUFFIXES) {
        io.rmSync(filePath + suffix, { force: true });
    }
}

function moveFile(from: string, to: string, io: SetAsideFileSystem): boolean {
    try {
        io.renameSync(from, to);
        return true;
    } catch {
        // Another disk, or a file Windows will not rename: copy it.
    }
    try {
        io.copyFileSync(from, to);
    } catch {
        removeQuietly(to, io);
        return false;
    }
    try {
        io.rmSync(from, { force: true });
        return true;
    } catch {
        // The original stays: its copy would be a second, diverging base.
        removeQuietly(to, io);
        return false;
    }
}

function removeQuietly(path: string, io: SetAsideFileSystem): void {
    try {
        io.rmSync(path, { force: true });
    } catch {
        /* nothing more to do */
    }
}

/** `rmdir`, never recursive: a folder that still holds a file stays. */
function removeEmptyFolder(folder: string, io: SetAsideFileSystem): void {
    try {
        io.rmdirSync(folder);
    } catch {
        /* not empty, or held: it stays */
    }
}
