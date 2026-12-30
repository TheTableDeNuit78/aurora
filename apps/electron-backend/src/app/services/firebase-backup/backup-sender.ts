/**
 * 3R-FIREBASE: sends what the outbox marked (`backup-outbox.ts` of the
 * database lib) to Hugo's Firebase backup — the oldest first, by bounded
 * multi-path PATCHes — and removes a mark only once its PATCH succeeded.
 * Hugo, 30 Nov 2026 at 19:39: « s'il n'y a pas de connexion, tout se fait,
 * tout se garde sur l'ordinateur, puis après ils sont envoyés à Firebase ».
 *
 * The send itself is `sendMarks` (`@iptvnator/shared/firebase-backup`), the
 * phone's too (the mobile app, 5.1); here, what is this PC's: a mark's place
 * and its value.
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
import {
    BACKUP_HASH_PREFIX,
    sendMarks,
} from '@iptvnator/shared/firebase-backup';
import type {
    BackupSendResult,
    SendMarksDeps,
} from '@iptvnator/shared/firebase-backup';
import { createHash } from 'node:crypto';
import { backupKindModule } from '@iptvnator/shared/database';
import type { BackupCoreKind, BackupMark } from '@iptvnator/shared/database';
import { sealAsync } from './backup-crypto';
import { firebaseKey } from './firebase-rest-client';

// Importers of the send's own names keep this path.
export {
    BACKUP_MAX_BYTES,
    BACKUP_MAX_PATHS,
    needsSignIn,
} from '@iptvnator/shared/firebase-backup';
export type {
    BackupHeardDates,
    BackupPlace,
    BackupSendErrorCode,
    BackupSendResult,
    BackupStamp,
} from '@iptvnator/shared/firebase-backup';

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

/**
 * What a send of this PC is given: `sendMarks`' own (`SendMarksDeps` says
 * each), less what is always the same here.
 *
 * - `readMarks`, `clearMarks`: `readBackupMarks`, `clearBackupMarks`.
 * - `heard`: the listening (`BackupListening`). What another PC changed while
 *   this one was away is heard, and applied (its older marks go), first.
 * - `checkKey`: `BackupKeyGuard.check`.
 */
export interface BackupSenderDeps extends Omit<
    SendMarksDeps<BackupMark>,
    'pathOf' | 'readsKeyFirst' | 'valueOf'
> {
    /** The backup key (32 bytes) that seals the accounts. */
    readonly key: Buffer;
    /** `readBackupItem`: the item's current value; `null` when gone. */
    readonly readItem: (
        mark: BackupMark
    ) =>
        | Record<string, unknown>
        | null
        | Promise<Record<string, unknown> | null>;
}

/**
 * The sha-256 of the text, behind a prefix `firebaseKey` never writes:
 * never the same as an unhashed segment, and the same text always gives
 * the same segment.
 */
export function hashedSegment(raw: string): string {
    return (
        BACKUP_HASH_PREFIX +
        createHash('sha256').update(raw, 'utf8').digest('hex')
    );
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

/** Sends every mark there is (`sendMarks`), each value read and sealed first. */
export function sendBackupMarks(
    deps: BackupSenderDeps
): Promise<BackupSendResult> {
    const { key, readItem, ...send } = deps;
    return sendMarks<BackupMark>({
        ...send,
        pathOf: backupPath,
        readsKeyFirst,
        valueOf: async (mark, path) => {
            const item = await readItem(mark);
            if (item === null || !isSealedKind(mark.kind)) return item;
            // The id last: the mark's key is the account's id (a sealed
            // module's own key), whatever the row says. A big M3U list
            // deflates off the main thread (3R-FIREBASE-M3U-TROP-GROSSE-F4).
            return sealAsync({ ...item, id: mark.key }, key, path);
        },
    });
}
