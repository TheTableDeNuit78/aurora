/** One request at a time across the runners that share it. */
export interface WelcomeCheckQueue {
    busy: Promise<unknown> | null;
}

/**
 * A check that starts `delayMs` after the last key typed. Each new schedule
 * forgets the one before (its timer, and the answer of a request already
 * sent); a request waits until the one in flight has settled, so there is
 * never two at once.
 */
export class WelcomeCheckRunner {
    private timer: ReturnType<typeof setTimeout> | null = null;
    private generation = 0;

    constructor(
        private readonly delayMs: number,
        private readonly queue: WelcomeCheckQueue = { busy: null }
    ) {}

    /** Forgets the waiting timer and the answer of the request in flight. */
    cancel(): void {
        this.generation++;
        this.dropPending();
    }

    /** Forgets only the waiting timer: a request already sent stays current. */
    dropPending(): void {
        if (this.timer !== null) clearTimeout(this.timer);
        this.timer = null;
    }

    /** A timer runs: the last key typed is less than the delay ago. */
    get waiting(): boolean {
        return this.timer !== null;
    }

    /** `fired`: when the delay is over, before the turn in the queue. */
    schedule(
        task: (isCurrent: () => boolean) => Promise<unknown>,
        fired?: () => void
    ): void {
        this.cancel();
        const owned = this.generation;
        const isCurrent = () => owned === this.generation;
        this.timer = setTimeout(() => {
            this.timer = null;
            fired?.();
            void this.run(task, isCurrent);
        }, this.delayMs);
    }

    private async run(
        task: (isCurrent: () => boolean) => Promise<unknown>,
        isCurrent: () => boolean
    ): Promise<void> {
        for (let busy = this.queue.busy; busy;) {
            await busy.catch(() => undefined);
            busy = this.queue.busy === busy ? null : this.queue.busy;
        }
        if (!isCurrent()) return;
        const run = task(isCurrent);
        this.queue.busy = run;
        try {
            await run;
        } catch {
            // Each task shows its own failure.
        } finally {
            if (this.queue.busy === run) this.queue.busy = null;
        }
    }
}
