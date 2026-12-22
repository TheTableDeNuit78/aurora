/**
 * 3R-FIREBASE: when the backup is sent (`sendBackupMarks`), with an injected
 * clock so every case is proven without waiting.
 *
 * - While marks arrive (a position saved every few seconds during a film),
 *   at most one send per 30 s: `changed()`. The first change after a quiet
 *   time leaves at once.
 * - On a stop — the player left, another episode, the app closing — at
 *   once: `flushNow()` (Hugo, 30 Nov 2026 at 20:04: « au moment où je quitte
 *   la série ou le film, ça doit bien enregistrer la dernière position »).
 * - Never two sends at the same time: a change or a stop during a send asks
 *   for one more send after it, never one per call.
 * - After a failure that can pass (no network, a timeout, a full quota, a
 *   server error, this PC), tried again later: 30 s, 1 min, 2 min… at most
 *   10 min apart; the first success starts again from 30 s. A change does
 *   not hasten a planned retry; a stop still tries at once.
 * - After a refusal that only signing in again can end (`needsSignIn`),
 *   nothing is tried until `signedIn()`. Nothing is lost meanwhile: the
 *   marks wait in the base.
 */
import { needsSignIn, type BackupSendResult } from './backup-sender';

export const BACKUP_SEND_INTERVAL_MS = 30_000;
export const BACKUP_RETRY_FIRST_MS = 30_000;
export const BACKUP_RETRY_MAX_MS = 600_000;

export interface BackupScheduleOptions {
    /** One send: `sendBackupMarks` with the app's current session. */
    readonly send: () => Promise<BackupSendResult>;
    /** Each send's result: a `needsSignIn` code asks Hugo to sign in. */
    readonly onResult?: (result: BackupSendResult) => void;
    readonly now?: () => number;
    readonly setTimer?: (run: () => void, ms: number) => unknown;
    readonly clearTimer?: (timer: unknown) => void;
    readonly intervalMs?: number;
    readonly retryFirstMs?: number;
    readonly retryMaxMs?: number;
}

/** A send that threw instead of answering: this PC failed, retried later. */
const THREW: BackupSendResult = {
    sent: 0,
    skipped: 0,
    left: true,
    error: 'local',
};

type Waiter = (result: BackupSendResult | null) => void;

export class BackupSchedule {
    private readonly send: () => Promise<BackupSendResult>;
    private readonly onResult?: (result: BackupSendResult) => void;
    private readonly now: () => number;
    private readonly setTimer: (run: () => void, ms: number) => unknown;
    private readonly clearTimer: (timer: unknown) => void;
    private readonly intervalMs: number;
    private readonly retryFirstMs: number;
    private readonly retryMaxMs: number;

    private timer: unknown = null;
    private planned = false;
    private running = false;
    /** Asked during a send: one more after it, soon or at once. */
    private again: 'no' | 'soon' | 'now' = 'no';
    private lastStart: number | null = null;
    private failures = 0;
    private signInNeeded = false;
    private stopped = false;
    /** `flushNow` callers whose send has not started yet. */
    private waiting: Waiter[] = [];

    constructor(options: BackupScheduleOptions) {
        this.send = options.send;
        this.onResult = options.onResult;
        this.now = options.now ?? Date.now;
        this.setTimer = options.setTimer ?? ((run, ms) => setTimeout(run, ms));
        this.clearTimer =
            options.clearTimer ??
            ((timer) => clearTimeout(timer as ReturnType<typeof setTimeout>));
        this.intervalMs = options.intervalMs ?? BACKUP_SEND_INTERVAL_MS;
        this.retryFirstMs = options.retryFirstMs ?? BACKUP_RETRY_FIRST_MS;
        this.retryMaxMs = options.retryMaxMs ?? BACKUP_RETRY_MAX_MS;
    }

    /** Failed sends in a row (0 after a success). */
    get failuresInRow(): number {
        return this.failures;
    }

    get waitingForSignIn(): boolean {
        return this.signInNeeded;
    }

    get sending(): boolean {
        return this.running;
    }

    /** A mark arrived: sent at most one interval after the last send. */
    changed(): void {
        if (this.stopped || this.signInNeeded) return;
        if (this.running) {
            if (this.again === 'no') this.again = 'soon';
            return;
        }
        // A send or a retry is already planned: it takes this change too.
        if (this.planned) return;
        this.plan(this.throttleDelay());
    }

    /**
     * A stop: sent at once (after the send under way, if any). Resolves with
     * the result of that send; `null` when nothing may be sent (stopped, or
     * waiting for a sign-in).
     */
    flushNow(): Promise<BackupSendResult | null> {
        if (this.stopped || this.signInNeeded) return Promise.resolve(null);
        return new Promise((resolve) => {
            this.waiting.push(resolve);
            if (this.running) this.again = 'now';
            else void this.run();
        });
    }

    /**
     * 3R-FIREBASE-HORS-LIGNE-ETAT: the network came back — a retry planned
     * after a failure leaves now, once (failing again, the next step of the
     * retries is planned, never a tight loop). Nothing else is hastened: no
     * failure (the 30 s cadence kept), a send under way, a sign-in awaited,
     * stopped.
     */
    retryNow(): void {
        if (this.stopped || this.signInNeeded || this.running) return;
        if (this.failures === 0 || !this.planned) return;
        void this.run();
    }

    /** Signed in again: the retries start over, and the queue goes now. */
    signedIn(): Promise<BackupSendResult | null> {
        this.signInNeeded = false;
        this.failures = 0;
        return this.flushNow();
    }

    /** Nothing more starts; a send under way ends normally. */
    stop(): void {
        this.stopped = true;
        this.cancel();
        this.release(null);
    }

    private async run(): Promise<void> {
        this.cancel();
        this.running = true;
        this.again = 'no';
        const waiters = this.waiting;
        this.waiting = [];
        this.lastStart = this.now();
        let result: BackupSendResult;
        try {
            result = await this.send();
        } catch {
            result = THREW;
        }
        this.running = false;
        this.settle(result);
        for (const resolve of waiters) resolve(result);
        try {
            this.onResult?.(result);
        } catch {
            // The app's listener never stops the schedule.
        }
    }

    private settle(result: BackupSendResult): void {
        const again = this.again;
        this.again = 'no';
        if (this.stopped) return;
        if (result.error === null) {
            this.failures = 0;
            if (again === 'now') void this.run();
            else if (again === 'soon' || result.left)
                this.plan(this.throttleDelay());
            return;
        }
        // A stop asked meanwhile learns why its marks still wait.
        this.release(result);
        if (needsSignIn(result.error)) {
            this.signInNeeded = true;
            return;
        }
        this.failures++;
        this.plan(this.retryDelay());
    }

    private throttleDelay(): number {
        if (this.lastStart === null) return 0;
        return Math.max(0, this.lastStart + this.intervalMs - this.now());
    }

    private retryDelay(): number {
        const delay = this.retryFirstMs * 2 ** (this.failures - 1);
        return Math.min(delay, this.retryMaxMs);
    }

    private plan(delayMs: number): void {
        this.cancel();
        this.planned = true;
        this.timer = this.setTimer(() => {
            this.planned = false;
            this.timer = null;
            if (this.stopped || this.signInNeeded) return;
            if (this.running) {
                if (this.again === 'no') this.again = 'soon';
                return;
            }
            void this.run();
        }, delayMs);
    }

    private cancel(): void {
        if (this.planned) this.clearTimer(this.timer);
        this.planned = false;
        this.timer = null;
    }

    private release(result: BackupSendResult | null): void {
        const waiters = this.waiting;
        this.waiting = [];
        for (const resolve of waiters) resolve(result);
    }
}
