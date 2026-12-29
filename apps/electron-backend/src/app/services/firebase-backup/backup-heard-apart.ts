/**
 * 5-RELECTURE-TITRES-ECOUTES-F3 (Hugo, 20 Dec 2026: « tres bien reduire tout
 * le temps en ms de chaque truc de l'app »): the titles heard, read back away
 * from the main process.
 *
 * Once a week at the start, on a new PC and after an account added, the whole
 * branch comes back: 100,730 titles, 13 MB for Hugo. Decoded, compared,
 * written and checked in the main process, no window answered for 8 s, 25 to
 * 30 s on a new PC. Now the main process only hands over the bytes that came
 * and the accounts they are tied to (`BackupTies`); a database worker of its
 * own runs `readBackHeard` (`DB_READ_BACK_HEARD`).
 *
 * The same result as `restoreBackup` then `verifyOn` (`backup-base.ts`) for
 * this branch, in the same order: applied, checked against what Firebase
 * holds, then its date. Two differences: the titles already the same are told
 * in memory, and what is written goes by short transactions with a pause
 * between two, so the base stays open to the app's own writes.
 */
import {
    addBackupMarks,
    applyHeardSlice,
    BACKUP_KINDS,
    backupKeyParts,
    heardStaysHere,
    noteBackupReadBack,
    readHeardTitles,
    refreshHeardShown,
} from '@iptvnator/shared/database';
import type {
    BackupItemKey,
    BackupRestoreResult,
    RemoteBackupItem,
} from '@iptvnator/shared/database';
import type Database from 'better-sqlite3';
import { tieChildren } from './backup-restore-children';
import type { BackupTies, TiedChildren } from './backup-restore-children';
import { backupItemsToResend } from './backup-verify';

export interface HeardReadBackRequest {
    /** The `heard` branch as Firebase sent it: its JSON, in UTF-8. */
    readonly json: Uint8Array;
    /** The accounts, as they were before this read-back wrote anything. */
    readonly ties: BackupTies;
    /** `applyBackupItems`'s (3R-FIREBASE-HORLOGE). */
    readonly localClockOffsetMs: number;
}

export interface HeardReadBackReply {
    readonly result: BackupRestoreResult & { readonly read: number };
    /** Titles missing or different in Firebase: marked, to be sent. */
    readonly marked: number;
    /** The titles shown may differ: the windows read their lists again. */
    readonly changed: boolean;
}

/** Titles per transaction: the base is closed some 10 ms at a time. */
const SLICE = 200;
/**
 * Between two transactions. A real wait: SQLite makes the other writer try
 * again after 1, 2, 5, 10… ms, and without one the base would almost never
 * be open at that moment.
 */
const PAUSE_MS = 10;

const pauseBetweenSlices = (): Promise<void> =>
    new Promise((resolve) => setTimeout(resolve, PAUSE_MS));

/** `run` on each slice of `all`, the base left open between two. */
async function bySlices<T>(
    all: readonly T[],
    run: (slice: readonly T[]) => void,
    pause: () => Promise<void>
): Promise<void> {
    for (let from = 0; from < all.length; from += SLICE) {
        run(all.slice(from, from + SLICE));
        await pause();
    }
}

export async function readBackHeard(
    db: Database.Database,
    { json, ties, localClockOffsetMs }: HeardReadBackRequest,
    pause: () => Promise<void> = pauseBetweenSlices
): Promise<HeardReadBackReply> {
    const tied: TiedChildren = {
        items: [],
        places: new Map(),
        outcome: { read: 0, failed: 0, ignored: 0, waiting: 0 },
    };
    tieChildren(
        'heard',
        JSON.parse(new TextDecoder().decode(json)),
        ties,
        tied
    );
    const result = { applied: 0, kept: 0, unchanged: 0, ...tied.outcome };

    // The titles of an account deleted elsewhere after them stay deleted.
    const goneAt = new Map<string, number>();
    for (const [segment, at] of ties.goneAt) {
        const id = ties.accounts.get(segment);
        if (id !== undefined) goneAt.set(id, at);
    }
    const before = readHeardTitles(db);
    const toApply: RemoteBackupItem[] = [];
    for (const item of tied.items) {
        const gone = goneAt.get(backupKeyParts(item.key)[0]);
        if (gone !== undefined && item.at <= gone) result.ignored += 1;
        else if (heardStaysHere(before.get(item.key), item))
            result.unchanged += 1;
        else toApply.push(item);
    }
    await bySlices(
        toApply,
        (slice) => {
            const applied = applyHeardSlice(db, slice, localClockOffsetMs);
            for (const name of Object.keys(applied) as (keyof typeof applied)[])
                result[name] += applied[name];
        },
        pause
    );
    const shownChanged = refreshHeardShown(db);

    // The check (`backup-verify.ts`). Not one transaction as for the other
    // kinds: a title changed here meanwhile has its own mark, never replaced
    // (`addBackupMarks`), and one gone is skipped by the sender.
    const here = toApply.length === 0 ? before : readHeardTitles(db);
    const lacking = backupItemsToResend({
        places: tied.places,
        keys: [...here.keys()].map((key): BackupItemKey => ({
            kind: 'heard',
            key,
        })),
        readItem: ({ key }) => ({ ...here.get(key) }),
    });
    let marked = 0;
    await bySlices(
        lacking,
        (slice) => {
            marked += addBackupMarks(db, slice);
        },
        pause
    );
    // Last: cut before this, the branch is read again at the next start.
    noteBackupReadBack(
        db,
        BACKUP_KINDS.filter((kind) => kind !== 'heard'),
        Date.now()
    );
    return { result, marked, changed: result.applied > 0 || shownChanged };
}
