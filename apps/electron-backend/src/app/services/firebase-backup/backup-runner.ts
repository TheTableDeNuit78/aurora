/**
 * The Firebase backup's engine: reads the settings (`BackupConfigStore`),
 * reads Firebase back once at start (`restoreBackup`: what is newer there
 * wins), marks what Firebase lacks (`backup-verify.ts`), and only then sends
 * the queue (`BackupSchedule` + `sendBackupMarks`).
 * Every dependency is injected: the client, the settings, the base (as
 * functions), the clock, the timers and the log.
 *
 * Never throws: an error (no network, Firebase refusing, the base failing,
 * a wrong key) is kept in `status()`, and the marks stay in the base until
 * a send writes them. After `stop()`, no request leaves.
 */
import type {
    BackupMark,
    BackupRestoreResult,
    RemoteBackupItem,
} from '@iptvnator/shared/database';
import type { BackupConfig } from './backup-config';
import { needsBackupKey, restoreBackup } from './backup-restore';
import type { BackupRestoreErrorCode } from './backup-restore';
import { BackupSchedule } from './backup-schedule';
import { needsSignIn, sendBackupMarks } from './backup-sender';
import type { BackupSendErrorCode, BackupSendResult } from './backup-sender';
import type { BackupRemotePlaces } from './backup-verify';
import { FirebaseBackupError } from './firebase-rest-client';
import type {
    FirebaseProjectConfig,
    FirebaseRestClient,
    FirebaseSession,
} from './firebase-rest-client';

/** How long the app's closing waits for the last send, by default. */
export const BACKUP_FLUSH_LIMIT_MS = 5_000;

type Awaitable<T> = T | Promise<T>;
type BackupClient = Pick<FirebaseRestClient, 'read' | 'update'>;

export type BackupRunnerState =
    /** Not configured, or stopped. */
    | 'off'
    /** Reading Firebase back, before any send. */
    | 'restoring'
    | 'ready'
    | 'sending'
    /** Firebase refused the session: Hugo signs in again. */
    | 'needs-sign-in'
    /** The backup key does not open the backup: his backup password again. */
    | 'needs-backup-key';

export interface BackupRunnerStatus {
    readonly state: BackupRunnerState;
    /** The last send or read-back that worked, ms since 1970. */
    readonly lastSuccessAt: number | null;
    /** The last error; `null` after a success. */
    readonly lastError: BackupSendErrorCode | BackupRestoreErrorCode | null;
}

export interface BackupRunnerDeps {
    readonly config: {
        read(): BackupConfig;
        saveSession(session: FirebaseSession | null): unknown;
    };
    /** A client for the project (`new FirebaseRestClient(project)`). */
    readonly createClient: (project: FirebaseProjectConfig) => BackupClient;
    readonly readMarks: (limit: number) => Awaitable<readonly BackupMark[]>;
    readonly readItem: (
        mark: BackupMark
    ) => Awaitable<Record<string, unknown> | null>;
    readonly clearMark: (mark: BackupMark) => Awaitable<boolean>;
    readonly localAccountIds: () => readonly string[];
    /** A `sealed` kind's keys on this PC (`readBackupKeys`). */
    readonly localKeys?: (kind: string) => readonly string[];
    readonly apply: (items: readonly RemoteBackupItem[]) => BackupRestoreResult;
    /**
     * After each read-back that worked, before the first send: a `put` mark
     * for each item Firebase lacks or holds otherwise, the branches skipped
     * left out — then the date of those read now and then, read this time
     * (`noteBackupReadBack`, in the same transaction); the marks added.
     */
    readonly verify?: (
        places: BackupRemotePlaces,
        skipped: readonly string[]
    ) => number;
    /**
     * The branches not due this time (C298 b, `backupKindsNotDue`): neither
     * read back nor checked. A failure here: every branch is read.
     */
    readonly readBackSkip?: (now: number) => readonly string[];
    readonly now?: () => number;
    readonly setTimer?: (run: () => void, ms: number) => unknown;
    readonly clearTimer?: (timer: unknown) => void;
    /** `BackupSchedule`'s, and the read-back's retries. */
    readonly intervalMs?: number;
    readonly retryFirstMs?: number;
    readonly retryMaxMs?: number;
    /** `flushNow` gives the hand back after this, sent or not. */
    readonly flushLimitMs?: number;
    /** The app's log: never a token, a key or a password. */
    readonly log?: (message: string, error?: unknown) => void;
    /** Each change of `status()`, for the Settings page. */
    readonly onStatus?: (status: BackupRunnerStatus) => void;
}

const DEFAULT_RETRY_FIRST_MS = 30_000;
const DEFAULT_RETRY_MAX_MS = 600_000;

const NOT_CONFIGURED: BackupConfig = {
    settings: null,
    session: null,
    key: null,
};

/** What a stopped engine's read-back applies: nothing. */
const NOTHING_APPLIED: BackupRestoreResult = {
    applied: 0,
    kept: 0,
    waiting: 0,
    unchanged: 0,
    ignored: 0,
    failed: 0,
};

export class FirebaseBackupRunner {
    private readonly deps: BackupRunnerDeps;
    private readonly now: () => number;
    private readonly setTimer: (run: () => void, ms: number) => unknown;
    private readonly clearTimer: (timer: unknown) => void;

    private booting: Promise<void> | null = null;
    private stopped = false;
    private client: BackupClient | null = null;
    private session: FirebaseSession | null = null;
    private key: Buffer | null = null;
    private deviceId = '';
    private schedule: BackupSchedule | null = null;
    private retryTimer: unknown = null;
    private retryPlanned = false;
    private restoreFailures = 0;
    private sending = false;

    private state: BackupRunnerState = 'off';
    private lastSuccessAt: number | null = null;
    private lastError: BackupRunnerStatus['lastError'] = null;

    constructor(deps: BackupRunnerDeps) {
        this.deps = deps;
        this.now = deps.now ?? Date.now;
        this.setTimer = deps.setTimer ?? ((run, ms) => setTimeout(run, ms));
        this.clearTimer =
            deps.clearTimer ??
            ((timer) => clearTimeout(timer as ReturnType<typeof setTimeout>));
    }

    status(): BackupRunnerStatus {
        const state =
            this.state === 'ready' && this.sending ? 'sending' : this.state;
        return {
            state,
            lastSuccessAt: this.lastSuccessAt,
            lastError: this.lastError,
        };
    }

    /** Twice is once: one engine. Resolves once the first read-back ended. */
    start(): Promise<void> {
        if (this.booting === null) this.booting = this.boot();
        return this.booting;
    }

    /** A write in the base: its mark leaves with the next send. */
    changed(): void {
        if (this.stopped) return;
        this.schedule?.changed();
    }

    /**
     * A stop of the player, the app closing: everything queued leaves now.
     * Resolves with the send's result, or `null` once `flushLimitMs` passed
     * (or nothing could be sent): the marks then stay in the base.
     */
    async flushNow(): Promise<BackupSendResult | null> {
        const schedule = this.schedule;
        if (schedule === null || this.stopped) return null;
        let timer: unknown = null;
        const limit = new Promise<null>((resolve) => {
            timer = this.setTimer(
                () => resolve(null),
                this.deps.flushLimitMs ?? BACKUP_FLUSH_LIMIT_MS
            );
        });
        try {
            return await Promise.race([
                schedule.flushNow().catch(() => null),
                limit,
            ]);
        } finally {
            this.clearTimer(timer);
        }
    }

    /**
     * Hugo signed in again (the Settings page saved the new session): the
     * engine reads its settings again and starts over where it stopped.
     */
    async signedIn(): Promise<void> {
        if (this.stopped) return;
        await this.booting;
        if (this.stopped) return;
        const config = this.readConfig();
        if (config.settings === null || config.session === null) return;
        this.session = config.session;
        if (this.schedule !== null && this.state === 'needs-sign-in') {
            this.lastError = null;
            this.setState('ready');
            await this.schedule.signedIn();
            return;
        }
        if (this.schedule === null) {
            this.booting = this.boot();
            await this.booting;
        }
    }

    /** Nothing more leaves; a request already sent ends on its own. */
    stop(): void {
        if (this.stopped) return;
        this.stopped = true;
        this.cancelRetry();
        this.schedule?.stop();
        this.setState('off');
    }

    private async boot(): Promise<void> {
        if (this.stopped) return;
        const config = this.readConfig();
        const settings = config.settings;
        if (settings === null) {
            this.setState('off');
            return;
        }
        if (config.session === null) {
            this.setState('needs-sign-in');
            return;
        }
        if (config.key === null) {
            this.setState('needs-backup-key');
            return;
        }
        this.session = config.session;
        this.key = config.key;
        this.deviceId = settings.deviceId;
        try {
            this.client = this.guarded(
                this.deps.createClient({
                    apiKey: settings.apiKey,
                    databaseUrl: settings.databaseUrl,
                })
            );
        } catch (error) {
            this.log('the Firebase client could not be made', error);
            this.lastError = 'not-configured';
            this.setState('off');
            return;
        }
        await this.restoreThenSchedule();
    }

    /** The read-back first; only then the sends (never an old value over a newer one). */
    private async restoreThenSchedule(): Promise<void> {
        this.retryPlanned = false;
        const client = this.client;
        const key = this.key;
        if (this.stopped || client === null || key === null) return;
        this.setState('restoring');
        let error: BackupRestoreErrorCode | null;
        let places: BackupRemotePlaces | null = null;
        let skipped: readonly string[] = [];
        try {
            skipped = this.deps.readBackSkip?.(this.now()) ?? [];
        } catch (failure) {
            this.log('the branches due could not be read on this PC', failure);
        }
        try {
            const outcome = await restoreBackup({
                client,
                session: this.currentSession(),
                onSession: (session) => this.keepSession(session),
                key,
                localAccountIds: this.deps.localAccountIds,
                localKeys: this.deps.localKeys,
                skipKinds: skipped,
                // Stopped while the last read was on its way (« Se
                // déconnecter », the app closing): nothing is written.
                apply: (items) =>
                    this.stopped ? NOTHING_APPLIED : this.deps.apply(items),
                onLocalError: (failure) =>
                    this.log('the read-back failed on this PC', failure),
                onPlaces: (read) => {
                    places = read;
                },
            });
            error = outcome.error;
        } catch (failure) {
            this.log('the read-back failed', failure);
            error = 'local';
        }
        if (this.stopped) return;
        if (error === null) {
            this.restoreFailures = 0;
            this.verify(places, skipped);
            // One status only: « ready » (startSchedule), never a 2nd « restoring ».
            this.lastSuccessAt = this.now();
            this.lastError = null;
            this.startSchedule();
            return;
        }
        this.lastError = error;
        if (needsBackupKey(error)) {
            this.setState('needs-backup-key');
            return;
        }
        if (error !== 'unreadable' && needsSignIn(error)) {
            this.setState('needs-sign-in');
            return;
        }
        // No network, Firebase busy, the base busy: read back again later;
        // the marks wait in the base meanwhile.
        this.restoreFailures++;
        this.setState('restoring');
        this.planRestore();
    }

    /**
     * What Firebase lacks gets its mark; the sends start whatever it gave.
     * A check that failed keeps the old date: read and checked next start.
     */
    private verify(
        places: BackupRemotePlaces | null,
        skipped: readonly string[]
    ): void {
        const verify = this.deps.verify;
        if (places === null || verify === undefined) return;
        try {
            const added = verify(places, skipped);
            if (added > 0)
                this.log(`${added} item(s) missing or different in Firebase`);
        } catch (error) {
            this.log('the check against Firebase failed on this PC', error);
        }
    }

    private startSchedule(): void {
        if (this.schedule === null) {
            this.schedule = new BackupSchedule({
                send: () => this.sendOnce(),
                onResult: (result) => this.onResult(result),
                now: this.deps.now,
                setTimer: this.deps.setTimer,
                clearTimer: this.deps.clearTimer,
                intervalMs: this.deps.intervalMs,
                retryFirstMs: this.deps.retryFirstMs,
                retryMaxMs: this.deps.retryMaxMs,
            });
        }
        this.setState('ready');
        // What waited in the base (an earlier session, the read-back) leaves.
        this.schedule.changed();
    }

    private async sendOnce(): Promise<BackupSendResult> {
        const client = this.client;
        const key = this.key;
        if (this.stopped || client === null || key === null)
            return { sent: 0, skipped: 0, left: true, error: 'offline' };
        this.sending = true;
        this.publish();
        try {
            return await sendBackupMarks({
                client,
                session: this.currentSession(),
                onSession: (session) => this.keepSession(session),
                key,
                deviceId: this.deviceId,
                readMarks: this.deps.readMarks,
                readItem: this.deps.readItem,
                clearMark: this.deps.clearMark,
                onLocalError: (failure) =>
                    this.log('a send failed on this PC', failure),
            });
        } finally {
            this.sending = false;
            this.publish();
        }
    }

    private onResult(result: BackupSendResult): void {
        if (this.stopped) return;
        if (result.error === null) {
            this.success();
            return;
        }
        this.lastError = result.error;
        if (needsSignIn(result.error)) this.setState('needs-sign-in');
        else this.publish();
    }

    private planRestore(): void {
        this.cancelRetry();
        const first = this.deps.retryFirstMs ?? DEFAULT_RETRY_FIRST_MS;
        const max = this.deps.retryMaxMs ?? DEFAULT_RETRY_MAX_MS;
        const delay = Math.min(first * 2 ** (this.restoreFailures - 1), max);
        this.retryPlanned = true;
        this.retryTimer = this.setTimer(() => {
            this.retryPlanned = false;
            void this.restoreThenSchedule();
        }, delay);
    }

    private cancelRetry(): void {
        if (this.retryPlanned) this.clearTimer(this.retryTimer);
        this.retryPlanned = false;
        this.retryTimer = null;
    }

    /** A client whose requests are refused once stopped: nothing leaves after. */
    private guarded(client: BackupClient): BackupClient {
        const refuse = (): Promise<never> =>
            Promise.reject(new FirebaseBackupError('offline'));
        return {
            read: <T = unknown>(
                session: FirebaseSession,
                path: readonly string[]
            ) => (this.stopped ? refuse() : client.read<T>(session, path)),
            update: (...args: Parameters<BackupClient['update']>) =>
                this.stopped ? refuse() : client.update(...args),
        };
    }

    private currentSession(): FirebaseSession {
        return this.session as FirebaseSession;
    }

    private keepSession(session: FirebaseSession): void {
        this.session = session;
        try {
            this.deps.config.saveSession(session);
        } catch (error) {
            this.log('the renewed session could not be kept', error);
        }
    }

    private readConfig(): BackupConfig {
        try {
            return this.deps.config.read();
        } catch (error) {
            this.log('the backup settings could not be read', error);
            return NOT_CONFIGURED;
        }
    }

    private success(): void {
        this.lastSuccessAt = this.now();
        this.lastError = null;
        this.publish();
    }

    private setState(state: BackupRunnerState): void {
        this.state = state;
        this.publish();
    }

    private publish(): void {
        try {
            this.deps.onStatus?.(this.status());
        } catch (error) {
            this.log('a status listener failed', error);
        }
    }

    private log(message: string, error?: unknown): void {
        try {
            this.deps.log?.(`Firebase backup: ${message}`, error);
        } catch {
            // The log must never stop the backup.
        }
    }
}
