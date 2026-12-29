/**
 * The backup's way into the app's base, in this process: the functions of
 * the base library (each tried there), on the better-sqlite3 connection
 * under the app's drizzle (`$client`). The queue's triggers fill it
 * whoever writes (the base's worker or this process); WAL and
 * `busy_timeout` let both use the same file.
 */
import type Database from 'better-sqlite3';
import {
    addBackupMarks,
    applyBackupItems,
    BACKUP_KINDS,
    backupKindsNotDue,
    clearBackupMarks,
    noteBackupReadBack,
    readBackupItem,
    readBackupKeys,
    readBackupMarks,
    readMirroredAppSettings,
    refreshTakenBackHeardFrench,
} from '@iptvnator/shared/database';
import { readBackHeard } from './backup-heard-apart';
import type {
    HeardReadBackReply,
    HeardReadBackRequest,
} from './backup-heard-apart';
import type { BackupBase } from './backup-service';
import { backupItemsToResend } from './backup-verify';
import type { BackupRemotePlaces } from './backup-verify';

const ACCOUNT_IDS_SQL = 'SELECT id FROM playlists';

/**
 * The check at each start (`backup-verify.ts`), in one IMMEDIATE
 * transaction: the keys, the values and the marks of one same state. In WAL,
 * a deferred one that reads then writes fails at once (SQLITE_BUSY, no
 * `busy_timeout`) if the other connection wrote in between. A branch not
 * read back this time (C298 b) is left out: its items have no place to
 * compare, and would all be sent again. The branches read now and then that
 * were read get their date in the same transaction: a check that fails keeps
 * the old one, so they are read and checked again at the next start.
 */
function verifyOn(
    sqlite: Database.Database,
    places: BackupRemotePlaces,
    skipped: readonly string[] = [],
    now: number = Date.now()
): number {
    const kinds =
        skipped.length === 0
            ? undefined
            : BACKUP_KINDS.filter((kind) => skipped.indexOf(kind) < 0);
    return sqlite
        .transaction(() => {
            const added = addBackupMarks(
                sqlite,
                backupItemsToResend({
                    places,
                    keys: readBackupKeys(sqlite, kinds),
                    readItem: (item) => readBackupItem(sqlite, item),
                })
            );
            noteBackupReadBack(sqlite, skipped, now);
            return added;
        })
        .immediate();
}

/**
 * 3R-FIREBASE-TOUT-PETIT: the settings a read-back wrote, all of them as the
 * base now keeps them, for the windows to take (a new PC). Never throws: a
 * window not told still asks for them when it opens.
 */
export type BackupSettingsRestored = (
    settings: Record<string, unknown>
) => void;

function tellSettings(
    sqlite: Database.Database,
    kinds: ReadonlySet<string>,
    onSettingsRestored: BackupSettingsRestored | undefined
): void {
    if (onSettingsRestored === undefined || !kinds.has('setting')) return;
    try {
        onSettingsRestored(readMirroredAppSettings(sqlite));
    } catch {
        // The window asks at its next start (`FIREBASE_BACKUP_READ_SETTINGS`).
    }
}

/**
 * 3R-ECOUTE-TOUT: a read-back wrote titles the listening read (a new PC); the
 * rows of the titles shown are already made again (`afterApply`), for the
 * worker's filter to take. Never throws: it reads them at the next start.
 */
export type BackupHeardRestored = () => void;

/**
 * C335 c: an account the read-back brought back took its provider's titles
 * kept on this PC (`heard-french-kept.ts`); their row of the titles shown is
 * made now. Whether one was; a failure: they show at the next start.
 */
function tookHeardBack(sqlite: Database.Database): boolean {
    try {
        return refreshTakenBackHeardFrench(sqlite).length > 0;
    } catch {
        return false;
    }
}

/**
 * 3R-FIREBASE-CATEGORIES-2-RELANCES (Hugo, 7 Dec 2026: « j'ai du relance 2
 * fois l'app sur mon pc pour voir que la ou les categories sont cache ou
 * revenu »): a category hidden or shown again on the other PC changes the
 * same lists. The read-back runs after the windows read them at the start,
 * so they were only seen at the start after: the windows read them again
 * now, as for the titles heard (`HEARD_FRENCH_CHANGED_EVENT`).
 */
const LIST_KINDS = ['heard', 'category'];

function tellHeard(
    kinds: ReadonlySet<string>,
    onHeardRestored: BackupHeardRestored | undefined,
    takenBack = false
): void {
    if (onHeardRestored === undefined) return;
    if (!LIST_KINDS.some((kind) => kinds.has(kind)) && !takenBack) return;
    try {
        onHeardRestored();
    } catch {
        // The filter reads the rows of the titles shown at its next start.
    }
}

/**
 * 3R-FIREBASE-PAGE-PREVENUE (Hugo, 7 Dec 2026, C376 C: the listening live):
 * each kind an `apply` wrote (another PC's change heard, or a read-back), for
 * the windows to read again at once what they show — favourites, history,
 * positions, accounts. Never throws: at worst they show at their next read.
 */
export type BackupApplied = (kinds: ReadonlySet<string>) => void;

function tellApplied(
    kinds: ReadonlySet<string>,
    onApplied: BackupApplied | undefined
): void {
    if (onApplied === undefined) return;
    try {
        onApplied(kinds);
    } catch {
        // The windows read them again at their next read.
    }
}

/**
 * Where the titles heard are read back (5-RELECTURE-TITRES-ECOUTES-F3): the
 * app asks a database worker of its own (`firebase-backup.events.ts`).
 */
export type BackupHeardReader = (
    request: HeardReadBackRequest
) => Promise<HeardReadBackReply>;

/** The base on a better-sqlite3 connection. */
export function backupBaseOf(
    sqlite: Database.Database,
    onSettingsRestored?: BackupSettingsRestored,
    onHeardRestored?: BackupHeardRestored,
    onApplied?: BackupApplied,
    readHeard: BackupHeardReader = (request) => readBackHeard(sqlite, request)
): BackupBase {
    return {
        readMarks: (limit) => readBackupMarks(sqlite, limit),
        readItem: (mark) => readBackupItem(sqlite, mark),
        clearMarks: (marks) => clearBackupMarks(sqlite, marks),
        localAccountIds: () =>
            (sqlite.prepare(ACCOUNT_IDS_SQL).all() as { id: unknown }[])
                .map((row) => row.id)
                .filter((id): id is string => typeof id === 'string'),
        localKeys: (kind) =>
            readBackupKeys(sqlite, [kind]).map((item) => item.key),
        apply: (items, localClockOffsetMs) =>
            applyBackupItems(
                sqlite,
                items,
                (kinds) => {
                    tellSettings(sqlite, kinds, onSettingsRestored);
                    tellHeard(kinds, onHeardRestored, tookHeardBack(sqlite));
                    tellApplied(kinds, onApplied);
                },
                localClockOffsetMs
            ),
        verify: (places, skipped) => verifyOn(sqlite, places, skipped),
        readBackHeard: async (json, ties, localClockOffsetMs) => {
            const reply = await readHeard({ json, ties, localClockOffsetMs });
            if (reply.changed) {
                const kinds = new Set(['heard']);
                tellHeard(kinds, onHeardRestored);
                tellApplied(kinds, onApplied);
            }
            return reply;
        },
        readBackSkip: (now) => backupKindsNotDue(sqlite, now),
    };
}

/**
 * The base under the app's drizzle (`getDatabase()`): drizzle-orm keeps the
 * better-sqlite3 connection as `$client`, which its type does not show.
 */
export function backupBaseOfDrizzle(
    db: unknown,
    onSettingsRestored?: BackupSettingsRestored,
    onHeardRestored?: BackupHeardRestored,
    onApplied?: BackupApplied,
    readHeard?: BackupHeardReader
): BackupBase {
    const client = (db as { $client?: unknown } | null)?.$client;
    if (
        typeof client !== 'object' ||
        client === null ||
        typeof (client as { prepare?: unknown }).prepare !== 'function'
    )
        throw new Error('the base has no SQLite connection');
    return backupBaseOf(
        client as Database.Database,
        onSettingsRestored,
        onHeardRestored,
        onApplied,
        readHeard
    );
}
