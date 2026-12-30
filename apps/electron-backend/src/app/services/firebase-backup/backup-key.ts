/**
 * The backup key at sign-in: drawn from Hugo's password, never kept in
 * clear (Hugo, 30 Nov 2026 19:53: only the accounts are sealed, choice b).
 *
 * The key's salt (`BackupKeyParams`) and its check (`keyCheck`) live in
 * Firebase, beside the backup (`users/<uid>/backupKey`, a branch the
 * read-back never reads): a 2nd PC, or this one after a reinstall, finds
 * the same key from the same password. The first PC makes them; the others
 * draw the key and test it against the check — a wrong one is refused
 * (`unreadable`) and nothing is written. Two PCs signing in for the very
 * first time at once: the params left in Firebase win. Then, before each
 * send, `BackupKeyGuard` tests the key against the check again.
 */
import {
    BACKUP_KEY_BRANCH,
    BackupCheckGuard,
    storedKeyOf,
} from '@iptvnator/shared/firebase-backup';
import type { BackupKeyVerdict } from '@iptvnator/shared/firebase-backup';
import {
    BackupCryptoError,
    deriveBackupKey,
    isRightKey,
    keyCheck,
    newKeyParams,
} from './backup-crypto';
import type { BackupKeyParams } from './backup-crypto';
import type {
    FirebaseRestClient,
    FirebaseSession,
} from './firebase-rest-client';

/** The branch under `users/<uid>`; never one of `BACKUP_BRANCHES`. */
export {
    BACKUP_KEY_BRANCH,
    BACKUP_KEY_FRESH_MS,
    storedKeyOf,
} from '@iptvnator/shared/firebase-backup';
export type { BackupKeyVerdict } from '@iptvnator/shared/firebase-backup';

export interface BackupKeyDeps {
    readonly client: Pick<FirebaseRestClient, 'read' | 'update'>;
    readonly session: FirebaseSession;
    /** Only here, the time of the sign-in; never kept. */
    readonly password: string;
    readonly deriveKey?: (
        password: string,
        params: BackupKeyParams
    ) => Promise<Buffer>;
    readonly newParams?: () => BackupKeyParams;
}

export interface BackupKeyResult {
    /** The 32-byte backup key. */
    readonly key: Buffer;
    /** The session, renewed or not by the requests. */
    readonly session: FirebaseSession;
    /** `true`: made now (the first PC); `false`: the one already there. */
    readonly created: boolean;
}

/**
 * The key for this Firebase account: the one already there (tested), or a
 * new one (written). Throws `BackupCryptoError('unreadable')` for a
 * password that does not open the backup, `BackupCryptoError('bad-params')`
 * for params that cannot be used, and the client's `FirebaseBackupError`.
 */
export async function obtainBackupKey(
    deps: BackupKeyDeps
): Promise<BackupKeyResult> {
    const derive = deps.deriveKey ?? deriveBackupKey;
    const makeParams = deps.newParams ?? newKeyParams;
    const base = ['users', deps.session.uid];
    const path = [...base, BACKUP_KEY_BRANCH];
    const first = await deps.client.read(deps.session, path);
    let session = first.session;
    const stored = storedKeyOf(first.value);
    if (stored !== null) {
        const key = await derive(deps.password, stored.params);
        if (stored.check === undefined) {
            session = await deps.client.update(session, base, {
                [`${BACKUP_KEY_BRANCH}/check`]: keyCheck(key),
            });
        } else if (!isRightKey(stored.check, key)) {
            throw new BackupCryptoError('unreadable');
        }
        return { key, session, created: false };
    }
    const params = makeParams();
    const key = await derive(deps.password, params);
    session = await deps.client.update(session, base, {
        [`${BACKUP_KEY_BRANCH}/params`]: params,
        [`${BACKUP_KEY_BRANCH}/check`]: keyCheck(key),
    });
    // Another PC may have written its own at the same moment: the params
    // left in Firebase are the ones every PC finds from now on.
    const again = await deps.client.read(session, path);
    session = again.session;
    const kept = storedKeyOf(again.value);
    if (kept === null || kept.params.salt === params.salt)
        return { key, session, created: true };
    const theirs = await derive(deps.password, kept.params);
    if (kept.check !== undefined && !isRightKey(kept.check, theirs))
        throw new BackupCryptoError('unreadable');
    return { key: theirs, session, created: false };
}

/**
 * 3R-FIREBASE-ANCIENNE-CLE-ECRIT (Hugo, 6 Dec 2026 at 23:21): before a PC
 * writes, its key is tested against the check in Firebase. After the backup
 * password changed on another PC, a PC still on the old key — its token
 * alive for up to an hour — sealed with it and locked every other PC out.
 * No check there (an old backup): right, and never written from here —
 * alone, beside another PC's new params, it would lock them all out; the
 * sign-in writes it (`obtainBackupKey`).
 */
export class BackupKeyGuard extends BackupCheckGuard {
    /** @param key The key this PC seals with. */
    constructor(
        client: Pick<FirebaseRestClient, 'read'>,
        key: Buffer,
        now?: () => number
    ) {
        super(client, (check) => isRightKey(check, key), now);
    }

    /**
     * The start's test, once read back (a sealed item to open may have said
     * nothing): `null` when it could not be read (no network…) — each send
     * then reads it before writing. Never throws.
     */
    async atStart(session: FirebaseSession): Promise<BackupKeyVerdict | null> {
        try {
            return await this.check(session, true);
        } catch {
            return null;
        }
    }
}
