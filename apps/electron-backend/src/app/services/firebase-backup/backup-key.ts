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
export const BACKUP_KEY_BRANCH = 'backupKey';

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

interface StoredKey {
    readonly params: BackupKeyParams;
    /** `undefined`: never written (an old or half backup): written now. */
    readonly check: unknown;
}

export function storedKeyOf(value: unknown): StoredKey | null {
    if (typeof value !== 'object' || value === null) return null;
    const stored = value as Record<string, unknown>;
    const params = stored['params'];
    if (typeof params !== 'object' || params === null) return null;
    const check = stored['check'];
    return {
        params: params as BackupKeyParams,
        check: check === null ? undefined : check,
    };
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
 * 3R-FIREBASE-ANCIENNE-CLE-ECRIT: how long a check that said « right » lets
 * a send without a sealed item leave without asking again. A sealed item —
 * the only write that would lock the other PCs out — always asks.
 */
export const BACKUP_KEY_FRESH_MS = 5 * 60_000;

export interface BackupKeyVerdict {
    /** `false`: the check is no longer this key's (changed on another PC). */
    readonly right: boolean;
    /** The session, renewed or not by the request. */
    readonly session: FirebaseSession;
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
export class BackupKeyGuard {
    private readonly client: Pick<FirebaseRestClient, 'read'>;
    /** The key this PC seals with. */
    private readonly key: Buffer;
    private readonly now: () => number;
    /** When a read of the check last said « right »; `null`: to read. */
    private rightAt: number | null = null;

    constructor(
        client: Pick<FirebaseRestClient, 'read'>,
        key: Buffer,
        now?: () => number
    ) {
        this.client = client;
        this.key = key;
        this.now = now ?? Date.now;
    }

    /**
     * Whether this key is still Firebase's: read now for a `sealed` send,
     * else trusted `BACKUP_KEY_FRESH_MS` after a read that said so (a clock
     * gone back trusts nothing). Throws the client's `FirebaseBackupError`
     * (no network…): nothing is known then, and nothing may leave.
     */
    async check(
        session: FirebaseSession,
        sealed: boolean
    ): Promise<BackupKeyVerdict> {
        const at = this.now();
        const rightAt = this.rightAt;
        const fresh =
            rightAt !== null &&
            at >= rightAt &&
            at - rightAt < BACKUP_KEY_FRESH_MS;
        if (sealed !== true && fresh) return { right: true, session };
        this.rightAt = null;
        const path = ['users', session.uid, BACKUP_KEY_BRANCH, 'check'];
        const read = await this.client.read(session, path);
        const right = read.value === null || isRightKey(read.value, this.key);
        if (right) this.rightAt = at;
        return { right, session: read.session };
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
