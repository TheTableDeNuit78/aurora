/**
 * Before a device writes, its key is tested against the check in Firebase
 * (3R-FIREBASE-ANCIENNE-CLE-ECRIT; Hugo, 6 Dec 2026 at 23:21): the same rule
 * for the PC (`backup-key.ts`, electron-backend) and for the app of the phone
 * (the mobile app, 5.1), each with its own way to open the check.
 */
import type { BackupKeyVerdict } from './backup-send';
import type {
    FirebaseRestClient,
    FirebaseSession,
} from './firebase-rest-client';
import { BACKUP_KEY_BRANCH } from './sealed-value';

/**
 * 3R-FIREBASE-ANCIENNE-CLE-ECRIT: how long a check that said « right » lets
 * a send without a sealed item leave without asking again. A sealed item —
 * the only write that would lock the other PCs out — always asks.
 */
export const BACKUP_KEY_FRESH_MS = 5 * 60_000;

export class BackupCheckGuard {
    private readonly client: Pick<FirebaseRestClient, 'read'>;
    /** Whether this device's key opens the check read. */
    private readonly opens: (check: unknown) => boolean | Promise<boolean>;
    private readonly now: () => number;
    /** When a read of the check last said « right »; `null`: to read. */
    private rightAt: number | null = null;

    constructor(
        client: Pick<FirebaseRestClient, 'read'>,
        opens: (check: unknown) => boolean | Promise<boolean>,
        now?: () => number
    ) {
        this.client = client;
        this.opens = opens;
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
        const right = read.value === null || (await this.opens(read.value));
        if (right) this.rightAt = at;
        return { right, session: read.session };
    }
}
