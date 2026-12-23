import { closeSync, openSync, readSync, statSync } from 'node:fs';
import { isDatabaseMarkedForCheck } from './database-check';
import { SCHEMA_GENERATION } from './schema-generation';

/** SQLite's file header (https://www.sqlite.org/fileformat.html, 1.3). */
const HEADER_BYTES = 100;
/** Its first 16 bytes: this text, then a zero byte. */
const HEADER_TEXT = 'SQLite format 3';
/** `user_version`, four bytes, the highest first. */
const USER_VERSION_OFFSET = 60;

/**
 * 5-LANCEMENT-BASE-OUVERTE-PENDANT-LA-PAGE-F4: whether opening this base is
 * known to be short — written by this very generation of the app, closed
 * whole, and not marked for a check. The app then opens it while its window
 * loads (deferred-events.ts).
 *
 * `false` for anything that may hold the main process, and the window with
 * it, for seconds: no base yet, an older one (its update copies his tables,
 * then migrates them), a newer one (the app asks), a damaged or marked one
 * (checked, rebuilt), a `-wal` with something in it (the last close was cut
 * short: SQLite reads it back, and the `user_version` read here may not be
 * the last one). Those open once the window is there, as before.
 *
 * Reads 100 bytes and two `stat`s; opens no connection, writes nothing, never
 * throws. A wrong answer costs time, never data: `initDatabase` keeps every
 * guard of its own.
 */
export function isDatabaseFileCurrent(filePath: string): boolean {
    try {
        if (isDatabaseMarkedForCheck(filePath)) return false;
        const journal = statSync(`${filePath}-wal`, { throwIfNoEntry: false });
        if (journal && journal.size > 0) return false;
        const header = readHeader(filePath);
        return (
            header !== null &&
            header.toString('latin1', 0, HEADER_TEXT.length) === HEADER_TEXT &&
            header[HEADER_TEXT.length] === 0 &&
            header.readUInt32BE(USER_VERSION_OFFSET) === SCHEMA_GENERATION
        );
    } catch {
        // No base, or one that will not read: the usual open says why.
        return false;
    }
}

function readHeader(filePath: string): Buffer | null {
    const file = openSync(filePath, 'r');
    try {
        const header = Buffer.alloc(HEADER_BYTES);
        const read = readSync(file, header, 0, HEADER_BYTES, 0);
        return read === HEADER_BYTES ? header : null;
    } finally {
        closeSync(file);
    }
}
