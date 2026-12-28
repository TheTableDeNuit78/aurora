/**
 * 3R-FIREBASE: sends what the outbox marked (`backup-outbox.ts` of the
 * database lib) to Hugo's Firebase backup — the oldest first, by bounded
 * multi-path PATCHes — and removes a mark only once its PATCH succeeded.
 * Hugo, 30 Nov 2026 at 19:39: « s'il n'y a pas de connexion, tout se fait,
 * tout se garde sur l'ordinateur, puis après ils sont envoyés à Firebase ».
 *
 * - Nothing is lost: an error (no network, a timeout, a refusal) removes
 *   nothing and stops the send; the next one starts again from there. The
 *   app closed during a send can at worst send an item twice, never lose one.
 * - Never an older value for a newer one: each value is read from the base
 *   when it is sent, and a mark changed meanwhile (a bigger `seq`) stays,
 *   to leave with its newer value (`clearBackupMarks` compares the `seq`).
 * - Never an account in clear at Google: its value is sealed
 *   (`backup-crypto.ts`) at its place — a big one deflated, and in parts
 *   under Firebase's 10 MiB a string (3R-FIREBASE-M3U-TROP-GROSSE-F4): an
 *   M3U list never stops the send —, and its id — which may be an address
 *   holding a provider user name and password — is hashed in every path and
 *   travels sealed inside the account.
 * - Each place holds `{ v, at, by }`: the value, when it changed (the base's
 *   clock, ms) and which PC changed it; a deletion leaves a dated trace
 *   `{ deleted: true, at, by }`, never a `null`, so another PC knows it is
 *   deleted, and since when. Older and newer saves are never mixed up.
 *
 * Layout under `users/<uid>` (one branch per kind, fixed depth: a PATCH
 * never writes a place inside another, and an account never covers its
 * favorites):
 *     accounts/<A>                         sealed account
 *     favorites/<A>/<type>/<xtream id>     live | movie | series
 *     recent/<A>/<type>/<xtream id>        history
 *     positions/<A>/<vod|episode>/<id>     playback position
 * with `<A>` = `accountSegment(account id)`; and one branch per module of
 * `backup-kinds.ts` (3R-FIREBASE-TOUT-PETIT): a `sealed` one at
 * `<branch>/<hash of its key>`, its value sealed with its key inside; an
 * `account` one as a favorite.
 */
import { createHash } from 'node:crypto';
import { backupKindModule } from '@iptvnator/shared/database';
import type { BackupCoreKind, BackupMark } from '@iptvnator/shared/database';
import { sealAsync } from './backup-crypto';
import type { BackupKeyVerdict } from './backup-key';
import {
    FirebaseBackupError,
    firebaseKey,
    type FirebaseErrorCode,
    type FirebaseRestClient,
    type FirebaseSession,
} from './firebase-rest-client';

/** Paths in one PATCH, at most. */
export const BACKUP_MAX_PATHS = 500;
/** About this much JSON in one PATCH (one bigger item still goes alone). */
export const BACKUP_MAX_BYTES = 256 * 1024;
/**
 * The Realtime Database refuses a path past 768 UTF-8 bytes — the whole path,
 * `users/<uid>` and the keys inside the value included, not each key alone:
 * Google's emulator refuses a key of 766 bytes under `users/<uid>`
 * (3R-FIREBASE-CLE-768-F4). Counted here as Firebase's SDKs count it, a « / »
 * before each key: never less than either of the server's two counts
 * (testing/fake-firebase.ts `lengthRefusal`, 3R-FIREBASE-FAUX-UN-OCTET-F2), so
 * a place that fits here is never refused.
 */
const MAX_PATH_BYTES = 768;
/** `/users/<uid>`, with a uid at the 128 characters Firebase allows at most. */
const USER_ROOT_BYTES = '/users/'.length + 128;
/** Kept for the keys inside a place (`/v/<column>`). */
const VALUE_ROOM_BYTES = 128;
/** What a place under `users/<uid>` (`<branch>/…`) may take, at most. */
const PLACE_BYTES = MAX_PATH_BYTES - USER_ROOT_BYTES - VALUE_ROOM_BYTES;
/** `firebaseKey` escapes `%` itself and only writes `%XX` (upper-case hex) or `%uXXXX`. */
const HASH_PREFIX = '%h';
/** `BACKUP_KEY_SEPARATOR` of `backup-outbox.ts`: keep both equal. */
const KEY_SEPARATOR = String.fromCharCode(0x1f);

export const BACKUP_BRANCHES: Readonly<Record<BackupCoreKind, string>> = {
    account: 'accounts',
    favorite: 'favorites',
    recent: 'recent',
    position: 'positions',
};

/** A kind's branch: the first four's, then each module's; `undefined` for none. */
export function backupBranch(kind: string): string | undefined {
    if (Object.prototype.hasOwnProperty.call(BACKUP_BRANCHES, kind))
        return BACKUP_BRANCHES[kind as BackupCoreKind];
    return backupKindModule(kind)?.branch;
}

/** Sealed at its place: an account, and a module of the `sealed` shape. */
export function isSealedKind(kind: string): boolean {
    return kind === 'account' || backupKindModule(kind)?.shape === 'sealed';
}

/**
 * Whether a send holding this kind reads the key's check in Firebase first,
 * whatever its last read said (`BackupKeyGuard`): a sealed item, and,
 * 3R-FIREBASE-MDP-CHANGE-ENVOYE-F5, every change Hugo makes by hand (a
 * favorite, a category, a setting…) — after the password changed on another
 * PC, it never leaves as if nothing had changed. Only what playback writes
 * by itself (a position every 15 s, the title seen) trusts a read under
 * `BACKUP_KEY_FRESH_MS`: no read of Firebase per send while he watches.
 */
export function readsKeyFirst(kind: string): boolean {
    if (isSealedKind(kind)) return true;
    return kind !== 'position' && kind !== 'recent';
}

/** `'unreadable'`: the key is no longer the backup's (`checkKey`). */
export type BackupSendErrorCode = FirebaseErrorCode | 'local' | 'unreadable';

export interface BackupSendResult {
    /** Marks whose value (or deletion) reached the backup. */
    readonly sent: number;
    /**
     * Puts whose row is gone (a cascade), and marks older than what Firebase
     * holds (`heard`): removed, nothing sent.
     */
    readonly skipped: number;
    /** Marks still waiting: an error, or changes made during the send. */
    readonly left: boolean;
    /** `'local'`: this PC failed (the base, the sealing); nothing removed. */
    readonly error: BackupSendErrorCode | null;
    /**
     * 3R-FIREBASE-ANNULER-ENVOI-F5: stopped by « Annuler » (or the engine
     * stopped) before its end — never a success; what was written stays
     * written, the rest waits in the base (`left`).
     */
    readonly cancelled?: true;
}

type Awaitable<T> = T | Promise<T>;

/** What the listening heard of Firebase (3R-FIREBASE-ENVOI-SANS-ECRASER). */
export interface BackupHeardDates {
    /** Every stream caught up, a few seconds at most; at once if none. */
    caughtUp(): Promise<void>;
    /** The newest date heard at `<branch>/<path>` (`backupPath`). */
    newestAt(path: string): number | undefined;
}

export interface BackupSenderDeps {
    readonly client: Pick<FirebaseRestClient, 'update'>;
    readonly session: FirebaseSession;
    /** Each renewed session, to keep: else every send renews the token. */
    readonly onSession?: (session: FirebaseSession) => void;
    /** The backup key (32 bytes) that seals the accounts. */
    readonly key: Buffer;
    /** This PC, written as `by` beside each value. */
    readonly deviceId: string;
    /**
     * 3R-FIREBASE-HORLOGE (C409 B): the gap of this PC's clock to
     * Firebase's (`backup-clock.ts`), added to each mark's date — the `at`
     * written, and the one compared with a date heard. Absent: 0.
     */
    readonly clockOffsetMs?: number;
    /** `readBackupMarks`: the oldest first, `limit` at most. */
    readonly readMarks: (limit: number) => Awaitable<readonly BackupMark[]>;
    /** `readBackupItem`: the item's current value; `null` when gone. */
    readonly readItem: (
        mark: BackupMark
    ) => Awaitable<Record<string, unknown> | null>;
    /** `clearBackupMarks`: each removed only if its `seq` did not grow. */
    readonly clearMarks: (marks: readonly BackupMark[]) => Awaitable<unknown>;
    /** Any error that is not Firebase's, for the app's log. */
    readonly onLocalError?: (error: unknown) => void;
    /**
     * 3R-FIREBASE-ENVOI-SANS-ECRASER: the listening (`BackupListening`).
     * Waited for first: what another PC changed while this one was away is
     * heard, and applied (its older marks go). Then a mark older than the
     * date heard at its place — another PC changed the item after this one —
     * is removed, never sent: the newer value stays in Firebase. Absent:
     * sent as before.
     */
    readonly heard?: BackupHeardDates;
    /**
     * 3R-FIREBASE-ANCIENNE-CLE-ECRIT: asked before each round that writes
     * or removes anything, `sealed` when it holds a sealed item
     * (`BackupKeyGuard.check`). Not `right` (the password changed on
     * another PC): the send stops with `'unreadable'`, nothing written nor
     * removed. Absent: never asked.
     */
    readonly checkKey?: (
        session: FirebaseSession,
        sealed: boolean
    ) => Promise<BackupKeyVerdict>;
    /**
     * 3R-FIREBASE-MDP-CHANGE-ENVOYE-F5: « Envoyer maintenant » — the key read
     * in Firebase first (`checkKey(session, true)`), even with nothing to
     * send: a password changed on another PC is said, never « Envoyé ».
     */
    readonly checkFirst?: boolean;
    /**
     * 3R-FIREBASE-ANNULER-ENVOI-F5: asked before each step that reaches
     * Firebase; `true`: nothing more is written (a request already sent
     * ends on its own), the result is `cancelled`.
     */
    readonly stopped?: () => boolean;
    /** 1 to `BACKUP_MAX_PATHS`. */
    readonly maxPaths?: number;
    /** 1 to `BACKUP_MAX_BYTES`. */
    readonly maxBytes?: number;
}

export interface BackupStamp {
    /**
     * When it changed, ms since 1970: by the base's clock, read as
     * Firebase's (`clockOffsetMs`, 3R-FIREBASE-HORLOGE).
     */
    readonly at: number;
    /** The PC that changed it. */
    readonly by: string;
}

export type BackupPlace =
    | (BackupStamp & { readonly v: unknown })
    | (BackupStamp & { readonly deleted: true });

interface Entry {
    readonly mark: BackupMark;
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
 * The sha-256 of the text, behind a prefix `firebaseKey` never writes:
 * never the same as an unhashed segment, and the same text always gives
 * the same segment.
 */
export function hashedSegment(raw: string): string {
    return HASH_PREFIX + createHash('sha256').update(raw, 'utf8').digest('hex');
}

/** A place's length as Firebase's SDKs count it: a « / » and each segment's bytes. */
function placeBytes(segments: readonly string[]): number {
    return segments.reduce(
        (bytes, segment) => bytes + 1 + Buffer.byteLength(segment, 'utf8'),
        0
    );
}

/** `firebaseKey`, or the hash when the escaped key alone overfills a place. */
export function backupPathSegment(raw: string): string {
    const key = firebaseKey(raw);
    return placeBytes([key]) <= PLACE_BYTES ? key : hashedSegment(raw);
}

/** The last account's: a check asks for the same one title after title. */
let lastAccount = { id: '', segment: '' };

/** An account id, always hashed: it may be an address with a password. */
export function accountSegment(accountId: string): string {
    if (accountId === '' || lastAccount.id !== accountId)
        lastAccount = { id: accountId, segment: hashedSegment(accountId) };
    return lastAccount.segment;
}

/**
 * The mark's place under `users/<uid>`, its segments escaped and joined by
 * `/` — also the place an account is sealed at. `null` when the key has
 * not the parts of its kind: such a mark is never sent, nor removed.
 */
export function backupPath(
    mark: Pick<BackupMark, 'kind' | 'key'>
): string | null {
    const branch = backupBranch(mark.kind);
    if (branch === undefined) return null;
    if (mark.kind === 'account') return `${branch}/${accountSegment(mark.key)}`;
    // Its key may hold an account id, an address: always hashed.
    if (isSealedKind(mark.kind)) return `${branch}/${hashedSegment(mark.key)}`;
    const parts = mark.key.split(KEY_SEPARATOR);
    if (parts.length !== 3) return null;
    const [account, type, id] = parts;
    const head = [branch, accountSegment(account)];
    const typeKey = backupPathSegment(type);
    const idKey = backupPathSegment(id);
    // The whole place within its room, the fewest segments hashed (the id
    // first): read back from the value's own fields (`backup-restore.ts`).
    const fits = (...tail: string[]): boolean =>
        placeBytes([...head, ...tail]) <= PLACE_BYTES;
    if (fits(typeKey, idKey)) return [...head, typeKey, idKey].join('/');
    const [typeHash, idHash] = [hashedSegment(type), hashedSegment(id)];
    const tail = fits(typeKey, idHash)
        ? [typeKey, idHash]
        : fits(typeHash, idKey)
          ? [typeHash, idKey]
          : [typeHash, idHash];
    return [...head, ...tail].join('/');
}

/**
 * Sends every mark there is, by rounds of `maxPaths` marks: their values
 * read and sealed first (an error there removes nothing), the key checked
 * (`checkKey`), the puts whose row is gone removed, then one PATCH per
 * batch, each mark removed once its batch is written. Stops at the first
 * error, or once a round reads the end of the queue.
 */
export async function sendBackupMarks(
    deps: BackupSenderDeps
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
    // Marks whose key cannot be read, the oldest: read again each round.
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
                    entries.some((entry) => readsKeyFirst(entry.mark.kind));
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
        const left = after.some((mark) => backupPath(mark) !== null);
        return { sent, skipped, left, error: null };
    } catch (error) {
        if (error instanceof FirebaseBackupError)
            return { sent, skipped, left: true, error: error.code };
        deps.onLocalError?.(error);
        return { sent, skipped, left: true, error: 'local' };
    }
}

async function prepare(
    marks: readonly BackupMark[],
    deps: BackupSenderDeps
): Promise<{ entries: Entry[]; gone: BackupMark[]; unreadable: number }> {
    const entries: Entry[] = [];
    const gone: BackupMark[] = [];
    let unreadable = 0;
    for (const mark of marks) {
        const path = backupPath(mark);
        if (path === null) {
            unreadable++;
            continue;
        }
        const there = deps.heard?.newestAt(path);
        if (there !== undefined && there > stampedAt(mark, deps)) {
            // Newer in Firebase: removed like a gone row, nothing written.
            gone.push(mark);
            continue;
        }
        const value = await placeValue(mark, path, deps);
        if (value === null) {
            gone.push(mark);
            continue;
        }
        const bytes = Buffer.byteLength(
            JSON.stringify({ [path]: value }),
            'utf8'
        );
        entries.push({ mark, path, value, bytes });
    }
    return { entries, gone, unreadable };
}

/** The mark's date by Firebase's clock (`clockOffsetMs`). */
function stampedAt(mark: BackupMark, deps: BackupSenderDeps): number {
    return mark.changedAt + (deps.clockOffsetMs ?? 0);
}

/** What the mark's place receives; `null` for a put whose row is gone. */
async function placeValue(
    mark: BackupMark,
    path: string,
    deps: BackupSenderDeps
): Promise<BackupPlace | null> {
    const stamp: BackupStamp = { at: stampedAt(mark, deps), by: deps.deviceId };
    if (mark.op === 'delete') return { deleted: true, ...stamp };
    const item = await deps.readItem(mark);
    if (item === null) return null;
    if (!isSealedKind(mark.kind)) return { v: item, ...stamp };
    // The id last: the mark's key is the account's id (a sealed module's own
    // key), whatever the row says. A big M3U list deflates off the main
    // thread (3R-FIREBASE-M3U-TROP-GROSSE-F4).
    const v = await sealAsync({ ...item, id: mark.key }, deps.key, path);
    return { v, ...stamp };
}

/** In order, at most `maxPaths` and about `maxBytes` each. */
function batches(
    entries: readonly Entry[],
    maxPaths: number,
    maxBytes: number
): Entry[][] {
    const all: Entry[][] = [];
    let batch: Entry[] = [];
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
