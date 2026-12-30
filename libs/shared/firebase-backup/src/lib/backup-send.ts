/**
 * The sending half of Hugo's backup, one text for the PC (`backup-sender.ts`,
 * electron-backend) and for the app of the phone (the mobile app, 5.1): the
 * marks of what he did, the oldest first, by bounded multi-path PATCHes, each
 * mark removed only once its PATCH succeeded.
 *
 * What differs from one device to the other is given: where its marks wait,
 * a mark's place in Firebase, its value. What must never differ is here:
 *
 * - Nothing is lost: an error removes nothing and stops the send; the next one
 *   starts again from there.
 * - Never an older value for a newer one: a mark older than the date heard at
 *   its place is removed, nothing written (`heard`).
 * - Nothing is written once the backup's password changed elsewhere
 *   (`checkKey`).
 * - Each place holds `{ v, at, by }`; a deletion leaves a dated trace, never a
 *   `null`, so the other devices know it is deleted, and since when.
 */
import {
    FirebaseBackupError,
    type FirebaseErrorCode,
    type FirebaseRestClient,
    type FirebaseSession,
} from './firebase-rest-client';

/** Paths in one PATCH, at most. */
export const BACKUP_MAX_PATHS = 500;
/** About this much JSON in one PATCH (one bigger item still goes alone). */
export const BACKUP_MAX_BYTES = 256 * 1024;

/** What Hugo did to one item, waiting to leave. */
export interface SendableMark {
    readonly kind: string;
    readonly key: string;
    readonly op: 'put' | 'delete';
    /** Milliseconds since 1970, by this device's clock. */
    readonly changedAt: number;
    /** Grows with each change; never given twice. */
    readonly seq: number;
}

/** `'unreadable'`: the key is no longer the backup's (`checkKey`). */
export type BackupSendErrorCode = FirebaseErrorCode | 'local' | 'unreadable';

export interface BackupSendResult {
    /** Marks whose value (or deletion) reached the backup. */
    readonly sent: number;
    /**
     * Puts whose item is gone (a cascade), and marks older than what Firebase
     * holds (`heard`): removed, nothing sent.
     */
    readonly skipped: number;
    /** Marks still waiting: an error, or changes made during the send. */
    readonly left: boolean;
    /** `'local'`: this device failed (its base, the sealing); nothing removed. */
    readonly error: BackupSendErrorCode | null;
    /**
     * 3R-FIREBASE-ANNULER-ENVOI-F5: stopped by « Annuler » (or the engine
     * stopped) before its end — never a success; what was written stays
     * written, the rest waits (`left`).
     */
    readonly cancelled?: true;
}

type Awaitable<T> = T | Promise<T>;

/** What was heard of Firebase (3R-FIREBASE-ENVOI-SANS-ECRASER). */
export interface BackupHeardDates {
    /** Heard to the end, a few seconds at most; at once if nothing listens. */
    caughtUp(): Promise<void>;
    /** The newest date heard at a mark's place (`pathOf`). */
    newestAt(path: string): number | undefined;
}

export interface BackupKeyVerdict {
    /** `false`: the check is no longer this key's (changed elsewhere). */
    readonly right: boolean;
    /** The session, renewed or not by the request. */
    readonly session: FirebaseSession;
}

export interface SendMarksDeps<M extends SendableMark> {
    readonly client: Pick<FirebaseRestClient, 'update'>;
    readonly session: FirebaseSession;
    /** Each renewed session, to keep: else every send renews the token. */
    readonly onSession?: (session: FirebaseSession) => void;
    /** This device, written as `by` beside each value. */
    readonly deviceId: string;
    /**
     * 3R-FIREBASE-HORLOGE (C409 B): the gap of this device's clock to
     * Firebase's (`backup-clock.ts`), added to each mark's date — the `at`
     * written, and the one compared with a date heard. Absent: 0.
     */
    readonly clockOffsetMs?: number;
    /** The oldest first, `limit` at most. */
    readonly readMarks: (limit: number) => Awaitable<readonly M[]>;
    /** Each removed only if its `seq` did not grow. */
    readonly clearMarks: (marks: readonly M[]) => Awaitable<unknown>;
    /**
     * The mark's place under `users/<uid>`, its segments escaped and joined
     * by `/`. `null`: it has none (yet), it is neither sent nor removed.
     */
    readonly pathOf: (mark: M) => string | null;
    /** What a put writes at its place; `null` when its item is gone. */
    readonly valueOf: (mark: M, path: string) => Awaitable<unknown>;
    /** Any error that is not Firebase's, for the app's log. */
    readonly onLocalError?: (error: unknown) => void;
    /**
     * 3R-FIREBASE-ENVOI-SANS-ECRASER: waited for first. Then a mark older
     * than the date heard at its place — another device changed the item
     * after this one — is removed, never sent. Absent: sent as it is.
     */
    readonly heard?: BackupHeardDates;
    /**
     * 3R-FIREBASE-ANCIENNE-CLE-ECRIT: asked before each round that writes or
     * removes anything; `readNow`: the check read in Firebase, whatever its
     * last read said. Not `right`: the send stops with `'unreadable'`,
     * nothing written nor removed. Absent: never asked.
     */
    readonly checkKey?: (
        session: FirebaseSession,
        readNow: boolean
    ) => Promise<BackupKeyVerdict>;
    /** Whether a send holding this kind reads the check first (`checkKey`). */
    readonly readsKeyFirst: (kind: string) => boolean;
    /** « Envoyer maintenant »: the check read first, even with nothing to send. */
    readonly checkFirst?: boolean;
    /** Asked before each step that reaches Firebase; `true`: `cancelled`. */
    readonly stopped?: () => boolean;
    /** 1 to `BACKUP_MAX_PATHS`. */
    readonly maxPaths?: number;
    /** 1 to `BACKUP_MAX_BYTES`. */
    readonly maxBytes?: number;
}

export interface BackupStamp {
    /** When it changed, ms since 1970, by Firebase's clock. */
    readonly at: number;
    /** The device that changed it. */
    readonly by: string;
}

export type BackupPlace =
    | (BackupStamp & { readonly v: unknown })
    | (BackupStamp & { readonly deleted: true });

interface Entry<M> {
    readonly mark: M;
    readonly path: string;
    readonly value: BackupPlace;
    readonly bytes: number;
}

/**
 * These ask Hugo to sign in again; any other error is tried again later. A
 * key no longer the backup's (`'unreadable'`) too: only his new password,
 * at a new sign-in, ends it — never a loop of retries.
 */
const SIGN_IN_CODES: readonly BackupSendErrorCode[] = [
    'unreadable',
    'denied',
    'signed-out',
    'not-configured',
    'sign-in-disabled',
    'wrong-credentials',
    'email-exists',
    'weak-password',
];

export function needsSignIn(code: BackupSendErrorCode): boolean {
    return SIGN_IN_CODES.includes(code);
}

/**
 * Sends every mark there is, by rounds of `maxPaths` marks: their values
 * read first (an error there removes nothing), the key checked (`checkKey`),
 * the puts whose item is gone removed, then one PATCH per batch, each mark
 * removed once its batch is written. Stops at the first error, or once a
 * round reads the end of the queue.
 */
export async function sendMarks<M extends SendableMark>(
    deps: SendMarksDeps<M>
): Promise<BackupSendResult> {
    const maxPaths = bounded(deps.maxPaths, BACKUP_MAX_PATHS);
    const maxBytes = bounded(deps.maxBytes, BACKUP_MAX_BYTES);
    let session = deps.session;
    const keep = (next: FirebaseSession): void => {
        if (next === session) return;
        session = next;
        deps.onSession?.(next);
    };
    let sent = 0;
    let skipped = 0;
    // Marks with no place, the oldest: read again each round.
    let stuck = 0;
    // « Envoyer maintenant »: the key read once first, even for nothing.
    let checkFirst = deps.checkFirst === true;
    // 3R-FIREBASE-ANNULER-ENVOI-F5: « Annuler », or the engine stopped.
    const stopped = (): boolean => deps.stopped?.() === true;
    const halted = (): BackupSendResult => ({
        sent,
        skipped,
        left: true,
        error: null,
        cancelled: true,
    });
    try {
        if (stopped()) return halted();
        await deps.heard?.caughtUp();
        for (;;) {
            if (stopped()) return halted();
            const limit = maxPaths + stuck;
            const marks = await deps.readMarks(limit);
            const { entries, gone, unreadable } = await prepare(marks, deps);
            if (
                deps.checkKey !== undefined &&
                (checkFirst || entries.length + gone.length > 0)
            ) {
                const readNow =
                    checkFirst ||
                    entries.some((entry) =>
                        deps.readsKeyFirst(entry.mark.kind)
                    );
                checkFirst = false;
                const verdict = await deps.checkKey(session, readNow);
                keep(verdict.session);
                // Said even once « Annuler » was asked: the password to retype.
                if (verdict.right !== true)
                    return { sent, skipped, left: true, error: 'unreadable' };
            }
            if (stopped()) return halted();
            if (gone.length > 0) {
                await deps.clearMarks(gone);
                skipped += gone.length;
            }
            for (const batch of batches(entries, maxPaths, maxBytes)) {
                if (stopped()) return halted();
                const changes: Record<string, BackupPlace> = {};
                for (const entry of batch) changes[entry.path] = entry.value;
                keep(
                    await deps.client.update(
                        session,
                        ['users', session.uid],
                        changes
                    )
                );
                // Written: its marks go, even if « Annuler » came meanwhile.
                await deps.clearMarks(batch.map((entry) => entry.mark));
                sent += batch.length;
            }
            stuck = unreadable;
            if (marks.length < limit) break;
        }
        const after = await deps.readMarks(maxPaths + stuck);
        const left = after.some((mark) => deps.pathOf(mark) !== null);
        return { sent, skipped, left, error: null };
    } catch (error) {
        if (error instanceof FirebaseBackupError)
            return { sent, skipped, left: true, error: error.code };
        deps.onLocalError?.(error);
        return { sent, skipped, left: true, error: 'local' };
    }
}

async function prepare<M extends SendableMark>(
    marks: readonly M[],
    deps: SendMarksDeps<M>
): Promise<{ entries: Entry<M>[]; gone: M[]; unreadable: number }> {
    const entries: Entry<M>[] = [];
    const gone: M[] = [];
    let unreadable = 0;
    for (const mark of marks) {
        const path = deps.pathOf(mark);
        if (path === null) {
            unreadable++;
            continue;
        }
        const stamp: BackupStamp = {
            // The mark's date by Firebase's clock.
            at: mark.changedAt + (deps.clockOffsetMs ?? 0),
            by: deps.deviceId,
        };
        const there = deps.heard?.newestAt(path);
        if (there !== undefined && there > stamp.at) {
            // Newer in Firebase: removed like a gone item, nothing written.
            gone.push(mark);
            continue;
        }
        let value: BackupPlace;
        if (mark.op === 'delete') value = { deleted: true, ...stamp };
        else {
            const v = await deps.valueOf(mark, path);
            if (v === null) {
                gone.push(mark);
                continue;
            }
            value = { v, ...stamp };
        }
        const bytes = utf8Bytes(JSON.stringify({ [path]: value }));
        entries.push({ mark, path, value, bytes });
    }
    return { entries, gone, unreadable };
}

const encoder = new TextEncoder();
const utf8Bytes = (text: string): number => encoder.encode(text).length;

/** In order, at most `maxPaths` and about `maxBytes` each. */
function batches<M>(
    entries: readonly Entry<M>[],
    maxPaths: number,
    maxBytes: number
): Entry<M>[][] {
    const all: Entry<M>[][] = [];
    let batch: Entry<M>[] = [];
    let bytes = 0;
    for (const entry of entries) {
        const full = batch.length >= maxPaths || bytes + entry.bytes > maxBytes;
        if (batch.length > 0 && full) {
            all.push(batch);
            batch = [];
            bytes = 0;
        }
        batch.push(entry);
        bytes += entry.bytes;
    }
    if (batch.length > 0) all.push(batch);
    return all;
}

function bounded(value: number | undefined, max: number): number {
    return value !== undefined && Number.isInteger(value) && value >= 1
        ? Math.min(value, max)
        : max;
}
