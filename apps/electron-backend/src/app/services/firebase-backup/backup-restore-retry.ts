/**
 * The start's read-back again after a failure (no network, Firebase busy, the
 * base busy): `retryFirstMs` after the first, doubled at each one after, up to
 * `retryMaxMs`; the marks wait in the base meanwhile. The network back: the
 * one planned leaves at once. Taken out of `backup-runner.ts` as it was
 * (3R-FIREBASE-HORLOGE: the engine over its 400 lines).
 */

export const BACKUP_RESTORE_RETRY_FIRST_MS = 30_000;
export const BACKUP_RESTORE_RETRY_MAX_MS = 600_000;

export interface BackupRestoreRetryHost {
    /** The read-back again (the engine's `restoreThenSchedule`). */
    readonly run: () => void;
    readonly setTimer: (run: () => void, ms: number) => unknown;
    readonly clearTimer: (timer: unknown) => void;
    /** Read at each failure (the engine's deps; tests: short times). */
    readonly firstMs: () => number | undefined;
    readonly maxMs: () => number | undefined;
}

export class BackupRestoreRetry {
    private readonly host: BackupRestoreRetryHost;
    private timer: unknown = null;
    private planned = false;
    private failures = 0;

    constructor(host: BackupRestoreRetryHost) {
        this.host = host;
    }

    /** A read-back that worked: the next failure waits the first delay. */
    succeeded(): void {
        this.failures = 0;
    }

    /** A read-back that failed: the next one planned, later than the last. */
    failed(): void {
        this.cancel();
        this.failures++;
        const first = this.host.firstMs() ?? BACKUP_RESTORE_RETRY_FIRST_MS;
        const max = this.host.maxMs() ?? BACKUP_RESTORE_RETRY_MAX_MS;
        const delay = Math.min(first * 2 ** (this.failures - 1), max);
        this.planned = true;
        this.timer = this.host.setTimer(() => {
            this.planned = false;
            this.host.run();
        }, delay);
    }

    /** The network back: the one planned leaves now; `false` without one. */
    now(): boolean {
        if (!this.planned) return false;
        this.cancel();
        this.host.run();
        return true;
    }

    /**
     * Nothing planned any more: a read-back starts (the sign-in's, the
     * network back's — the one planned would read again once it ended:
     * 3R-FIREBASE-RELECTURE-DOUBLE-MINUTERIE-F5), or the engine stopped.
     */
    cancel(): void {
        if (this.planned) this.host.clearTimer(this.timer);
        this.planned = false;
        this.timer = null;
    }
}
