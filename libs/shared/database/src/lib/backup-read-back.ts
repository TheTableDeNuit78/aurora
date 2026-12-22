import type Database from 'better-sqlite3';
import { BACKUP_KIND_MODULES } from './backup-kinds';

/**
 * C298 b (taken by window 1 on the night of 3 Dec 2026, `notes/CHOIX.md`):
 * a big branch — the titles the listening read — is not read back at each
 * start, nor checked against this PC (the check would send every title
 * again). It is read when its table is empty on this PC (a new PC, a
 * reinstall), or once its last read-back is `readBackEveryMs` old: a branch
 * erased in the console comes back within that time.
 *
 * The date of the last read-back that worked lives in `app_state`, under
 * `aurora:backup:read-back:<kind>`: never under `aurora:settings:`, so it
 * never goes to Firebase (each PC keeps its own).
 */

export const BACKUP_READ_BACK_PREFIX = 'aurora:backup:read-back:';

const READ_DATE_SQL = 'SELECT value FROM app_state WHERE key = ?';
const WRITE_DATE_SQL =
    `INSERT INTO app_state (key, value, updated_at) VALUES (?, ?, datetime('now')) ` +
    `ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`;

/** When this kind was last read back on this PC; `null` never (or unreadable). */
function lastReadBack(db: Database.Database, kind: string): number | null {
    const row = db
        .prepare(READ_DATE_SQL)
        .get(`${BACKUP_READ_BACK_PREFIX}${kind}`) as
        { value: unknown } | undefined;
    const at = Number(row?.value);
    return row === undefined || !Number.isSafeInteger(at) || at < 0 ? null : at;
}

/** Its table has no row on this PC: everything is to read. */
function tableEmpty(db: Database.Database, from: string): boolean {
    return db.prepare(`SELECT 1 FROM ${from} LIMIT 1`).get() === undefined;
}

/** `date_created` in seconds, UTC (SQLite's own `datetime('now')`); NULL when unreadable. */
const CREATED_S = `CAST(strftime('%s', date_created) AS INTEGER)`;
const ACCOUNT_SINCE_SQL =
    `SELECT 1 FROM playlists WHERE strftime('%s', date_created) IS NULL ` +
    `OR ((${CREATED_S} + 1) * 1000 > ? AND ${CREATED_S} * 1000 <= ?) LIMIT 1`;

/**
 * 3R-FIREBASE-RELIRE-COMPTE-NEUF: an account of this PC created after the
 * last read-back (`at`), whose branches Firebase may hold, or whose creation
 * date cannot be read. The date is kept to the second: one created in the
 * second of the read-back counts as after it. One created after `now` (the
 * clock turned back) does not count: the read-back would note an older date
 * than its own, and read again at each start.
 */
function accountCreatedSince(
    db: Database.Database,
    at: number,
    now: number
): boolean {
    return db.prepare(ACCOUNT_SINCE_SQL).get(at, now) !== undefined;
}

/**
 * The kinds not to read back now: those read now and then, with rows on this
 * PC and a read-back less than `readBackEveryMs` old. A date ahead of `now`
 * (the clock turned back) counts as old: the branch is read. A branch kept
 * under an account is read too once an account came after its read-back
 * (3R-FIREBASE-RELIRE-COMPTE-NEUF: one added before Firebase could read it).
 */
export function backupKindsNotDue(
    db: Database.Database,
    now: number
): string[] {
    const out: string[] = [];
    for (const module of BACKUP_KIND_MODULES) {
        const every = module.readBackEveryMs;
        if (every === undefined) continue;
        const at = lastReadBack(db, module.kind);
        if (at === null || at > now || now - at >= every) continue;
        if (tableEmpty(db, module.source[1])) continue;
        if (module.shape === 'account' && accountCreatedSince(db, at, now))
            continue;
        out.push(module.kind);
    }
    return out;
}

/** After a read-back that worked: the date of each kind read now and then, read this time. */
export function noteBackupReadBack(
    db: Database.Database,
    skipped: readonly string[],
    now: number
): void {
    const write = db.prepare(WRITE_DATE_SQL);
    for (const module of BACKUP_KIND_MODULES) {
        if (module.readBackEveryMs === undefined) continue;
        if (skipped.indexOf(module.kind) >= 0) continue;
        write.run(`${BACKUP_READ_BACK_PREFIX}${module.kind}`, String(now));
    }
}
