/**
 * 3R-FIREBASE-ENVOI-SANS-ECRASER: what the listening heard, for the sends.
 *
 * `hear`: the newest date heard at each place (`<branch>/<path>`, the same
 * id as a send's `backupPath`), applied, kept out or not applied yet; a
 * change of this PC older than it never leaves (`BackupSenderDeps.heard`):
 * a PC back online, or one that sends late, never writes over what another
 * PC changed after it.
 *
 * `wait`: a send first waits for every stream opening, or open, to take its
 * first event — its whole branch, what changed while this PC was away —,
 * `maxMs` at most; at once when nothing listens (offline, stopped, no
 * listening at all) or a stream only waits to open again.
 */

/** A send waits this long at most for the streams to catch up. */
export const BACKUP_SEND_CATCH_UP_MS = 10_000;

export class BackupCatchUp {
    private readonly newest = new Map<string, number>();
    /** Sends waiting for every stream to catch up. */
    private waiters: (() => void)[] = [];
    private readonly isCaughtUp: () => boolean;
    private readonly setTimer: (run: () => void, ms: number) => unknown;
    private readonly clearTimer: (timer: unknown) => void;

    /** `isCaughtUp`: no stream opening or without its first event. */
    constructor(
        isCaughtUp: () => boolean,
        setTimer: (run: () => void, ms: number) => unknown,
        clearTimer: (timer: unknown) => void
    ) {
        this.isCaughtUp = isCaughtUp;
        this.setTimer = setTimer;
        this.clearTimer = clearTimer;
    }

    /** A date heard at a place: kept if newer, never lowered. */
    hear(id: string, at: number): void {
        const heard = this.newest.get(id);
        if (heard === undefined || at > heard) this.newest.set(id, at);
    }

    /** The newest date heard at `<branch>/<path>`; `undefined`: none. */
    newestAt(id: string): number | undefined {
        return this.newest.get(id);
    }

    /** Resolves once caught up (`release`), or after `maxMs`. */
    wait(maxMs: number): Promise<void> {
        if (this.isCaughtUp()) return Promise.resolve();
        return new Promise((resolve) => {
            const done = (): void => {
                this.clearTimer(timer);
                resolve();
            };
            const timer = this.setTimer(() => {
                this.waiters = this.waiters.filter((one) => one !== done);
                resolve();
            }, maxMs);
            this.waiters.push(done);
        });
    }

    /** Caught up (or not listening any more): the sends waiting go. */
    release(): void {
        if (!this.isCaughtUp()) return;
        const waiters = this.waiters;
        this.waiters = [];
        for (const done of waiters) done();
    }
}
