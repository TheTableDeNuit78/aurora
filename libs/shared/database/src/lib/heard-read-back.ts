import type Database from 'better-sqlite3';
import { HEARD_FRENCH_PREFIX } from '@iptvnator/shared/interfaces';
import { BACKUP_HEARD_MODULE } from './backup-kind-heard';
import { BACKUP_OUTBOX_TABLE } from './backup-outbox';
import type {
    BackupRestoreResult,
    RemoteBackupItem,
} from './backup-restore-items';
import { refreshTakenBackHeardFrench } from './heard-french-kept';
import {
    HEARD_FRENCH_TABLE,
    refreshShownHeardFrench,
    shownHeardFrenchValue,
} from './heard-french-store';
import { preparedOnce } from './prepared-once';

/**
 * 5-RELECTURE-TITRES-ECOUTES-F3: the titles heard read back from Firebase, by
 * short transactions. `applyBackupItems` takes every kind in one: with Hugo's
 * 100,730 titles, a new PC kept the base closed to every other write — a
 * star, a position — for 25 s. A title stands alone, so a read-back cut
 * between two slices loses nothing: its date is noted last, and the next
 * start reads the branch again.
 *
 * The rules are `applyBackupItems`'s: a change of this PC not sent yet, as
 * new as the remote one, stays; the marks the triggers post are taken back in
 * the same transaction; a title SQLite refuses is counted `failed` alone.
 */
const LAST_SQL = `SELECT COALESCE(MAX(seq), 0) AS seq FROM ${BACKUP_OUTBOX_TABLE}`;
const MARK_SQL = `SELECT changed_at AS at FROM ${BACKUP_OUTBOX_TABLE} WHERE kind = 'heard' AND item_key = ?`;
const REPLACED_SQL = `DELETE FROM ${BACKUP_OUTBOX_TABLE} WHERE kind = 'heard' AND item_key = ?`;
const POSTED_SQL = `DELETE FROM ${BACKUP_OUTBOX_TABLE} WHERE seq > ?`;

/** One slice, in a transaction that waits for its turn to write (IMMEDIATE). */
export function applyHeardSlice(
    db: Database.Database,
    items: readonly RemoteBackupItem[],
    /** What to add to a date of this PC's clock (`applyBackupItems`). */
    localClockOffsetMs = 0
): BackupRestoreResult {
    const one = db.transaction((item: RemoteBackupItem) => {
        const outcome = BACKUP_HEARD_MODULE.apply(db, item);
        // Its older mark, if any: the remote value replaced that change.
        if (outcome === 'applied') preparedOnce(db, REPLACED_SQL).run(item.key);
        return outcome;
    });
    return db
        .transaction((): BackupRestoreResult => {
            const result: BackupRestoreResult = {
                applied: 0,
                kept: 0,
                waiting: 0,
                unchanged: 0,
                ignored: 0,
                failed: 0,
            };
            const last = preparedOnce(db, LAST_SQL).get() as { seq: number };
            // Read before the first write: a title given through a link to
            // another account posts a mark there, which is not a change of his.
            const marks = items.map(
                ({ key }) =>
                    preparedOnce(db, MARK_SQL).get(key) as
                        { at: number } | undefined
            );
            items.forEach((item, index) => {
                const mark = marks[index];
                let outcome: keyof BackupRestoreResult = 'failed';
                if (
                    mark !== undefined &&
                    mark.at + localClockOffsetMs >= item.at
                )
                    outcome = 'kept';
                else
                    try {
                        outcome = one(item);
                    } catch {
                        // Refused by SQLite: nothing of it half-written.
                    }
                result[outcome] += 1;
            });
            preparedOnce(db, POSTED_SQL).run(last.seq);
            return result;
        })
        .immediate();
}

/** The accounts with titles heard, or with a row of the titles shown. */
const ACCOUNTS_SQL =
    `SELECT id FROM playlists p WHERE EXISTS (SELECT 1 FROM ${HEARD_FRENCH_TABLE} WHERE playlist_id = p.id) ` +
    `OR EXISTS (SELECT 1 FROM app_state WHERE key = '${HEARD_FRENCH_PREFIX}' || p.id)`;
const SHOWN_SQL = 'SELECT value FROM app_state WHERE key = ?';

/**
 * After the slices: the row of the titles shown of each account, made again
 * when it differs — of every account, for a read-back cut before this point.
 * Compared outside a transaction: most weeks, nothing is written. Whether
 * one changed.
 */
export function refreshHeardShown(db: Database.Database): boolean {
    let changed = false;
    for (const { id } of db.prepare(ACCOUNTS_SQL).all() as { id: string }[]) {
        const row = db.prepare(SHOWN_SQL).get(`${HEARD_FRENCH_PREFIX}${id}`) as
            { value: unknown } | undefined;
        if (row?.value === shownHeardFrenchValue(db, id)) continue;
        db.transaction(() => refreshShownHeardFrench(db, id)).immediate();
        changed = true;
    }
    return refreshTakenBackHeardFrench(db).length > 0 || changed;
}
