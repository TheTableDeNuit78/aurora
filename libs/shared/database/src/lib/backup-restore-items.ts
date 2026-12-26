import type Database from 'better-sqlite3';
import { readBackupItem } from './backup-items';
import type { BackupItemValue } from './backup-items';
import {
    applyBackupSetting,
    backupSettingsBefore,
} from './backup-kind-setting';
import type { BackupSettingsBefore } from './backup-kind-setting';
import { afterBackupApply, backupKindModule } from './backup-kinds';
import {
    markBackupSettingsAgain,
    mergeBackupSetting,
} from './backup-setting-merge';
import {
    BACKUP_ACCOUNT_COLUMNS,
    BACKUP_OUTBOX_TABLE,
    backupKeyParts,
} from './backup-outbox';
import type { BackupKind } from './backup-outbox';
import {
    FAVORITE_COLUMNS,
    POSITION_COLUMNS,
    normalized,
    q,
    sameColumns,
    type Bindable,
} from './backup-restore-columns';
import {
    giveBackAccountPlaces,
    keepAccountPlaces,
    markPlacesGivenBack,
} from './download-places';

/**
 * 3R-FIREBASE: the backup read back at start-up, applied to the base.
 *
 * Hugo, 30 Nov 2026 at 19:53 (choice a): at each start the app reads
 * Firebase back and takes what is newer there. The plan, point 3: an old
 * backup never goes over a new one, the newest wins item by item, and a
 * restore never overwrites an item that is newer on the PC.
 *
 * For each remote item (a value or a `deleted` trace, with its `at`):
 * - a mark of the outbox for the same item, changed at or after `at` (its
 *   date read by Firebase's clock, `localClockOffsetMs`): the PC keeps its
 *   own (its change has not left yet, and it is newer);
 * - else the remote one is written, only when it differs from the row;
 * - the children of an account deleted remotely come back only when they
 *   changed after that deletion;
 * - a favourite or a history entry whose title the PC has not imported
 *   yet (a new PC), or whose account is not here: left in Firebase,
 *   counted `waiting`; the next start takes it;
 * - every mark the triggers post while writing is taken back in the same
 *   transaction (else all would leave again, dated today), and the older
 *   mark of an item the remote one replaced goes too (it would send the
 *   old value over the newer one). Any other mark stays.
 * Each item is written inside its own savepoint: one that SQLite refuses is
 * counted `failed` and leaves nothing half-written.
 */

export interface RemoteBackupItem {
    readonly kind: BackupKind;
    /** The outbox key, the account's own id first (see `BackupMark`). */
    readonly key: string;
    /** When it changed, in ms, as the sender stamped it. */
    readonly at: number;
    readonly deleted?: boolean;
    /** The row as `readBackupItem` reads it; a field Firebase dropped is null. */
    readonly value?: BackupItemValue | null;
}

export interface BackupRestoreResult {
    /** Written (or deleted) from the remote. */
    applied: number;
    /** The PC has a newer change not sent yet. */
    kept: number;
    /** Its account or its title is not on the PC yet. */
    waiting: number;
    /** Already the same on the PC. */
    unchanged: number;
    /** Child of an account deleted remotely after it. */
    ignored: number;
    /** Malformed, or refused by SQLite. */
    failed: number;
}

type Outcome = keyof BackupRestoreResult;

const markId = (kind: string, key: string): string => `${kind}:${key}`;
const MAX_SEQ_SQL = `SELECT COALESCE(MAX(seq), 0) AS seq FROM ${BACKUP_OUTBOX_TABLE}`;

export function applyBackupItems(
    sqliteDb: Database.Database,
    items: readonly RemoteBackupItem[],
    /** Each kind written at least once, after the transaction committed. */
    onAppliedKinds?: (kinds: ReadonlySet<string>) => void,
    /**
     * 3R-FIREBASE-HORLOGE (C409 B): what to add to a date of this PC's clock
     * (a mark's `changed_at`) to read it as Firebase's, as the sender stamps
     * it (`backup-clock.ts`); 0 when not measured.
     */
    localClockOffsetMs = 0
): BackupRestoreResult {
    const result: BackupRestoreResult = {
        applied: 0,
        kept: 0,
        waiting: 0,
        unchanged: 0,
        ignored: 0,
        failed: 0,
    };
    const statements = new Map<string, Database.Statement>();
    const stmt = (sql: string): Database.Statement => {
        let found = statements.get(sql);
        if (found === undefined) {
            found = sqliteDb.prepare(sql);
            statements.set(sql, found);
        }
        return found;
    };

    const accountDeletedAt = new Map<string, number>();
    for (const item of items) {
        if (item.kind === 'account' && item.deleted === true) {
            accountDeletedAt.set(item.key, item.at);
        }
    }
    // Accounts first: a new account must exist before its favourites.
    const ordered: RemoteBackupItem[] = [];
    for (const item of items) if (item.kind === 'account') ordered.push(item);
    for (const item of items) if (item.kind !== 'account') ordered.push(item);

    let localMarks = new Map<string, number>();
    /** Merged lists this PC holds more of: they leave again (3R-FIREBASE-VIDER-ACCUEIL-F5). */
    let resend: string[] = [];
    /** T3: what this PC had before this read-back wrote anything. */
    let settingsBefore: BackupSettingsBefore = { app: false, names: new Set() };
    /** The downloads' places given back with an account, still this PC's own. */
    const givenBack = new Map<string, number>();

    const accountExists = (id: string): boolean =>
        stmt('SELECT 1 FROM playlists WHERE id = ?').get(id) !== undefined;

    const contentId = (
        accountId: string,
        type: string,
        xtreamId: string
    ): number | null => {
        const row = stmt(
            'SELECT c.id AS id FROM content c ' +
                'JOIN categories cat ON cat.id = c.category_id ' +
                'WHERE cat.playlist_id = ? AND c.type = ? AND c.xtream_id = ? ' +
                'ORDER BY c.id LIMIT 1'
        ).get(accountId, type, xtreamId) as { id: number } | undefined;
        return row === undefined ? null : row.id;
    };

    const applyAccount = (item: RemoteBackupItem): Outcome => {
        const local = readBackupItem(sqliteDb, item);
        if (item.deleted === true) {
            if (local === null) return 'unchanged';
            keepAccountPlaces(sqliteDb, item.key);
            stmt('DELETE FROM playlists WHERE id = ?').run(item.key);
            return 'applied';
        }
        if (item.value === undefined || item.value === null) return 'failed';
        const remote = normalized(item.value, BACKUP_ACCOUNT_COLUMNS);
        if (
            local !== null &&
            sameColumns(local, remote, BACKUP_ACCOUNT_COLUMNS)
        ) {
            return 'unchanged';
        }
        const values: Bindable[] = [];
        for (const column of BACKUP_ACCOUNT_COLUMNS)
            values.push(remote[column]);
        if (local !== null) {
            const sets: string[] = [];
            for (const column of BACKUP_ACCOUNT_COLUMNS)
                sets.push(`${q(column)} = ?`);
            stmt(`UPDATE playlists SET ${sets.join(', ')} WHERE id = ?`).run(
                ...values,
                item.key
            );
        } else {
            const columns: string[] = ['"id"'];
            const marks: string[] = ['?'];
            for (const column of BACKUP_ACCOUNT_COLUMNS) {
                columns.push(q(column));
                marks.push('?');
            }
            stmt(
                `INSERT INTO playlists (${columns.join(', ')}) VALUES (${marks.join(', ')})`
            ).run(item.key, ...values);
            // Before the backup's own positions, each with its real date: the
            // newest wins, whether they come in this read-back or in a later one.
            const places = giveBackAccountPlaces(sqliteDb, item.key);
            for (const [key, at] of places) {
                localMarks.set(markId('position', key), at);
                givenBack.set(key, at);
            }
        }
        return 'applied';
    };

    /** The key's type and provider id must be the value's own. */
    const keyMatches = (
        remote: Record<string, Bindable>,
        typeColumn: string,
        idColumn: string,
        parts: string[]
    ): boolean =>
        remote[typeColumn] !== null &&
        remote[idColumn] !== null &&
        String(remote[typeColumn]) === parts[1] &&
        String(remote[idColumn]) === parts[2];

    const applyFavorite = (
        item: RemoteBackupItem,
        parts: string[]
    ): Outcome => {
        const [accountId, type, xtreamId] = parts;
        const local = readBackupItem(sqliteDb, item);
        const where = 'WHERE playlist_id = ? AND type = ? AND xtream_id = ?';
        if (item.deleted === true) {
            if (local === null) return 'unchanged';
            stmt(`DELETE FROM favorites ${where}`).run(
                accountId,
                type,
                xtreamId
            );
            return 'applied';
        }
        if (item.value === undefined || item.value === null) return 'failed';
        const remote = normalized(item.value, FAVORITE_COLUMNS);
        if (!keyMatches(remote, 'type', 'xtream_id', parts)) return 'failed';
        if (local !== null) {
            if (sameColumns(local, remote, FAVORITE_COLUMNS))
                return 'unchanged';
            const sets: string[] = [];
            const values: Bindable[] = [];
            for (const column of FAVORITE_COLUMNS) {
                if (column === 'type' || column === 'xtream_id') continue;
                sets.push(`${q(column)} = ?`);
                values.push(remote[column]);
            }
            stmt(`UPDATE favorites SET ${sets.join(', ')} ${where}`).run(
                ...values,
                accountId,
                type,
                xtreamId
            );
            return 'applied';
        }
        if (!accountExists(accountId)) return 'waiting';
        const content = contentId(accountId, type, xtreamId);
        if (content === null) return 'waiting';
        const columns: string[] = ['"content_id"', '"playlist_id"'];
        const marks: string[] = ['?', '?'];
        const values: Bindable[] = [content, accountId];
        for (const column of FAVORITE_COLUMNS) {
            columns.push(q(column));
            marks.push('?');
            values.push(remote[column]);
        }
        stmt(
            `INSERT INTO favorites (${columns.join(', ')}) VALUES (${marks.join(', ')})`
        ).run(...values);
        return 'applied';
    };

    const applyRecent = (item: RemoteBackupItem, parts: string[]): Outcome => {
        const [accountId, type, xtreamId] = parts;
        const local = readBackupItem(sqliteDb, item);
        if (item.deleted === true) {
            if (local === null) return 'unchanged';
            stmt(
                'DELETE FROM recently_viewed WHERE playlist_id = ? AND content_id IN ' +
                    '(SELECT id FROM content WHERE type = ? AND xtream_id = ?)'
            ).run(accountId, type, xtreamId);
            return 'applied';
        }
        if (item.value === undefined || item.value === null) return 'failed';
        const remote = normalized(item.value, [
            'type',
            'xtream_id',
            'viewed_at',
        ]);
        if (!keyMatches(remote, 'type', 'xtream_id', parts)) return 'failed';
        if (local !== null) {
            if ((local['viewed_at'] ?? null) === remote['viewed_at'])
                return 'unchanged';
            // The row `readBackupItem` reads: the latest one of that title.
            const row = stmt(
                'SELECT rv.id AS id FROM recently_viewed rv ' +
                    'JOIN content c ON c.id = rv.content_id ' +
                    'WHERE rv.playlist_id = ? AND c.type = ? AND c.xtream_id = ? ' +
                    'ORDER BY rv.viewed_at DESC, rv.id DESC LIMIT 1'
            ).get(accountId, type, xtreamId) as { id: number };
            stmt('UPDATE recently_viewed SET viewed_at = ? WHERE id = ?').run(
                remote['viewed_at'],
                row.id
            );
            return 'applied';
        }
        if (!accountExists(accountId)) return 'waiting';
        const content = contentId(accountId, type, xtreamId);
        if (content === null) return 'waiting';
        stmt(
            'INSERT INTO recently_viewed (content_id, playlist_id, viewed_at) VALUES (?, ?, ?)'
        ).run(content, accountId, remote['viewed_at']);
        return 'applied';
    };

    /** A position names its title by provider id: no imported title needed. */
    const applyPosition = (
        item: RemoteBackupItem,
        parts: string[]
    ): Outcome => {
        const [accountId, contentType, xtreamId] = parts;
        const local = readBackupItem(sqliteDb, item);
        const where =
            'WHERE playlist_id = ? AND content_type = ? AND content_xtream_id = ?';
        if (item.deleted === true) {
            if (local === null) return 'unchanged';
            stmt(`DELETE FROM playback_positions ${where}`).run(
                accountId,
                contentType,
                xtreamId
            );
            return 'applied';
        }
        if (item.value === undefined || item.value === null) return 'failed';
        const remote = normalized(item.value, POSITION_COLUMNS);
        if (!keyMatches(remote, 'content_type', 'content_xtream_id', parts)) {
            return 'failed';
        }
        if (local !== null) {
            if (sameColumns(local, remote, POSITION_COLUMNS))
                return 'unchanged';
            const sets: string[] = [];
            const values: Bindable[] = [];
            for (const column of POSITION_COLUMNS) {
                if (column === 'content_type' || column === 'content_xtream_id')
                    continue;
                sets.push(`${q(column)} = ?`);
                values.push(remote[column]);
            }
            stmt(
                `UPDATE playback_positions SET ${sets.join(', ')} ${where}`
            ).run(...values, accountId, contentType, xtreamId);
            return 'applied';
        }
        if (!accountExists(accountId)) return 'waiting';
        const columns: string[] = ['"playlist_id"'];
        const marks: string[] = ['?'];
        const values: Bindable[] = [accountId];
        for (const column of POSITION_COLUMNS) {
            columns.push(q(column));
            marks.push('?');
            values.push(remote[column]);
        }
        stmt(
            `INSERT INTO playback_positions (${columns.join(', ')}) VALUES (${marks.join(', ')})`
        ).run(...values);
        return 'applied';
    };

    const decide = (item: RemoteBackupItem): Outcome => {
        if (typeof item.at !== 'number' || !Number.isFinite(item.at))
            return 'failed';
        // 3R-FIREBASE-TOUT-PETIT: a kind of `backup-kinds.ts`; a `sealed`
        // one has no account in its key (an account is never a module).
        const module = backupKindModule(item.kind);
        let parts: string[] = [];
        if (module ? module.shape === 'account' : item.kind !== 'account') {
            parts = backupKeyParts(item.key);
            if (parts.length !== 3) return 'failed';
            const deletedAt = accountDeletedAt.get(parts[0]);
            if (deletedAt !== undefined && item.at <= deletedAt)
                return 'ignored';
        }
        // 3R-FIREBASE-VIDER-ACCUEIL-F5: a merged list merges whatever its
        // date — a change of this PC not sent yet stays in it, and leaves.
        if (item.kind === 'setting') {
            const merged = mergeBackupSetting(sqliteDb, item);
            if (merged !== null) {
                if (merged.resend) resend.push(item.key);
                return merged.outcome;
            }
        }
        const localAt = localMarks.get(markId(item.kind, item.key));
        // Both dates by Firebase's clock: the remote one as stamped.
        if (localAt !== undefined && localAt + localClockOffsetMs >= item.at)
            return 'kept';
        if (item.kind === 'setting')
            return applyBackupSetting(sqliteDb, item, settingsBefore);
        if (module !== undefined) return module.apply(sqliteDb, item);
        switch (item.kind) {
            case 'account':
                return applyAccount(item);
            case 'favorite':
                return applyFavorite(item, parts);
            case 'recent':
                return applyRecent(item, parts);
            case 'position':
                return applyPosition(item, parts);
            default:
                return 'failed';
        }
    };

    // One savepoint per item (a transaction inside a transaction).
    const one = sqliteDb.transaction((item: RemoteBackupItem): Outcome => {
        const outcome = decide(item);
        if (outcome === 'applied') {
            // Its older mark, if any: the remote value replaced that change.
            stmt(
                `DELETE FROM ${BACKUP_OUTBOX_TABLE} WHERE kind = ? AND item_key = ?`
            ).run(item.kind, item.key);
        }
        return outcome;
    });

    /** The items written, for the modules that keep more (`afterApply`). */
    const applied: RemoteBackupItem[] = [];
    const all = sqliteDb.transaction((): ReadonlySet<string> => {
        const before = (stmt(MAX_SEQ_SQL).get() as { seq: number }).seq;
        localMarks = new Map<string, number>();
        resend = [];
        settingsBefore = backupSettingsBefore(sqliteDb);
        const marks = stmt(
            `SELECT kind, item_key, changed_at FROM ${BACKUP_OUTBOX_TABLE}`
        ).all() as { kind: string; item_key: string; changed_at: number }[];
        for (const mark of marks) {
            localMarks.set(markId(mark.kind, mark.item_key), mark.changed_at);
        }
        for (const item of ordered) {
            let outcome: Outcome;
            try {
                outcome = one(item);
            } catch {
                outcome = 'failed';
            }
            result[outcome] += 1;
            if (outcome === 'applied') applied.push(item);
            // The backup's place is newer, or the same: ours does not leave.
            const taken = outcome === 'applied' || outcome === 'unchanged';
            if (taken && item.kind === 'position') givenBack.delete(item.key);
        }
        // In this transaction: a failure undoes the whole read-back.
        const kinds = afterBackupApply(sqliteDb, applied);
        // The marks the triggers posted while restoring.
        stmt(`DELETE FROM ${BACKUP_OUTBOX_TABLE} WHERE seq > ?`).run(before);
        markBackupSettingsAgain(sqliteDb, resend);
        markPlacesGivenBack(sqliteDb, givenBack);
        return kinds;
    });
    const appliedKinds = all();
    if (appliedKinds.size > 0) onAppliedKinds?.(appliedKinds);
    return result;
}
