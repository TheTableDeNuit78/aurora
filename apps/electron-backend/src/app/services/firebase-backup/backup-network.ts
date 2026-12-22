/**
 * 3R-FIREBASE-HORS-LIGNE-ETAT: the PC's network, as the backup engine needs
 * it. Hugo, 3 Dec 2026: « j'ai pas eu hors ligne sur mon ecran » — the
 * Settings page only said « Hors ligne » after a send had failed, and the
 * send after the network came back could wait up to 10 min.
 *
 * Every few seconds, one reading of `isOnline` (Electron's `net.isOnline()`:
 * `false` = surely offline, `true` = perhaps online; a local call, never a
 * request). The engine hears only the changes: lost (`false`), back
 * (`true`). A reading that throws counts as online — the backup is never
 * held back by it — and is logged once. Its timers never keep the process
 * alive, and stop with the engine.
 */

/** How often the network is looked at (as the queue's watch). */
export const BACKUP_NETWORK_INTERVAL_MS = 5_000;

export interface BackupNetworkDeps {
    /** `net.isOnline()`: only `false` means offline. */
    readonly isOnline: () => boolean;
    /** Each change only: `false` once lost, `true` once back. */
    readonly onChange: (online: boolean) => void;
    readonly setTimer?: (run: () => void, ms: number) => unknown;
    readonly clearTimer?: (timer: unknown) => void;
    readonly intervalMs?: number;
    /** The app's log: never an address, a key or an e-mail. */
    readonly log?: (message: string, error?: unknown) => void;
}

function defaultTimer(run: () => void, ms: number): unknown {
    const timer = setTimeout(run, ms);
    // Never keeps the process alive on its own.
    (timer as { unref?: () => void }).unref?.();
    return timer;
}

export class BackupNetwork {
    private readonly deps: BackupNetworkDeps;
    private readonly setTimer: (run: () => void, ms: number) => unknown;
    private readonly clearTimer: (timer: unknown) => void;
    private readonly intervalMs: number;
    /** The last reading: online until a reading says otherwise. */
    private online = true;
    private timer: unknown = null;
    private started = false;
    private stopped = false;
    private warned = false;

    constructor(deps: BackupNetworkDeps) {
        this.deps = deps;
        this.setTimer = deps.setTimer ?? defaultTimer;
        this.clearTimer =
            deps.clearTimer ??
            ((timer) => clearTimeout(timer as ReturnType<typeof setTimeout>));
        this.intervalMs = deps.intervalMs ?? BACKUP_NETWORK_INTERVAL_MS;
    }

    /** Starts looking; twice is once; never after `stop()`. */
    start(): void {
        if (this.started || this.stopped) return;
        this.started = true;
        this.plan();
    }

    /** One reading now; the engine hears it only if it changed. Never throws. */
    look(): void {
        if (this.stopped) return;
        const online = this.read();
        if (online === this.online) return;
        this.online = online;
        this.log(
            online ? 'the network is back' : 'no network: kept on this PC'
        );
        try {
            this.deps.onChange(online);
        } catch (error) {
            this.log('the network change could not be handled', error);
        }
    }

    /** Final: no reading after this. */
    stop(): void {
        this.stopped = true;
        if (this.timer !== null) this.clearTimer(this.timer);
        this.timer = null;
    }

    private read(): boolean {
        try {
            return this.deps.isOnline() !== false;
        } catch (error) {
            if (!this.warned) {
                this.warned = true;
                this.log('the network state could not be read', error);
            }
            return true;
        }
    }

    private plan(): void {
        if (this.stopped) return;
        this.timer = this.setTimer(() => {
            this.timer = null;
            this.look();
            this.plan();
        }, this.intervalMs);
    }

    private log(message: string, error?: unknown): void {
        try {
            this.deps.log?.(message, error);
        } catch {
            // The log must never stop the watch.
        }
    }
}
