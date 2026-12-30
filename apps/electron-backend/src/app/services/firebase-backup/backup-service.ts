/**
 * Hugo's Firebase backup in the app: one engine at a time, its watch over
 * the queue, and what Settings → Backup asks of it (sign in, sign out, read
 * Firebase back, send now). No Electron here: everything is injected, so
 * the whole of it is tried against the fake Firebase.
 *
 * Hugo, 30 Nov 2026 19:39: « s'il n'y a pas de connexion, tout se fait,
 * tout se garde sur l'ordinateur, puis après ils sont envoyés à Firebase.
 * Firebase, ça serait comme une backup ». Without a backup configured,
 * nothing runs and nothing is asked of the network. The password is only
 * used during the sign-in, to draw the backup key: it is never kept nor
 * given back; only the key, sealed by Windows, is kept.
 */
import { randomUUID } from 'node:crypto';
import type { BackupMark } from '@iptvnator/shared/database';
import type {
    FirebaseBackupAnswer,
    FirebaseBackupSignIn,
    FirebaseBackupState,
    FirebaseBackupStatus,
} from '@iptvnator/shared/interfaces';
import type { BackupConfig, BackupConfigWrite } from './backup-config';
import type { BackupKeyParams } from './backup-crypto';
import { obtainBackupKey } from './backup-key';
import { BACKUP_FLUSH_LIMIT_MS, FirebaseBackupRunner } from './backup-runner';
import type { BackupRunnerDeps } from './backup-runner';
import type { BackupRunnerTunables } from './backup-runner-types';
import {
    BACKUP_RESTORE_ANSWER_LIMIT_MS,
    codeOf,
    idleStateOf,
    notReadyCodeOf,
    sendErrorOf,
    settlesWithin,
    trimmed,
} from './backup-service-state';
import type { BackupKnown as Known } from './backup-service-state';
import type { BackupRemotePlaces } from './backup-verify';
import { BackupWatch } from './backup-watch';
import type { BackupWatchDeps } from './backup-watch';
import type {
    FirebaseProjectConfig,
    FirebaseRestClient,
    FirebaseSession,
} from './firebase-rest-client';

type Awaitable<T> = T | Promise<T>;

/** The app's base, as the engine and the watch use it. */
export interface BackupBase {
    readMarks(limit: number): Awaitable<readonly BackupMark[]>;
    readItem(mark: BackupMark): Awaitable<Record<string, unknown> | null>;
    clearMarks(marks: readonly BackupMark[]): Awaitable<unknown>;
    localAccountIds(): readonly string[];
    /** A `sealed` kind's keys on this PC (`readBackupKeys`). */
    localKeys?(kind: string): readonly string[];
    /**
     * The engine's (`localClockOffsetMs`: `applyBackupItems`'s,
     * 3R-FIREBASE-HORLOGE).
     */
    apply: BackupRunnerDeps['apply'];
    /**
     * The check after each read-back (`backup-verify.ts`), the branches not
     * read this time left out, then the date of the others: marks added.
     */
    verify?(places: BackupRemotePlaces, skipped: readonly string[]): number;
    /** The titles heard, read back away from this process; absent: as the rest. */
    readBackHeard?: BackupRunnerDeps['readBackHeard'];
    /** The branches not due this time (C298 b, `backupKindsNotDue`). */
    readBackSkip?(now: number): readonly string[];
}

/** `BackupConfigStore`'s part used here. */
export interface BackupConfigPort {
    read(): BackupConfig;
    write(config: BackupConfig): BackupConfigWrite;
    saveSession(session: FirebaseSession | null): BackupConfigWrite;
    clear(): boolean;
}

type OptionalCall = 'changePassword' | 'readBytes' | 'sendPasswordReset';

export type BackupServiceClient = Pick<
    FirebaseRestClient,
    'signIn' | 'signUp' | 'read' | 'update'
> &
    Partial<Pick<FirebaseRestClient, OptionalCall>>;

export interface FirebaseBackupServiceDeps {
    readonly store: BackupConfigPort;
    readonly createClient: (
        project: FirebaseProjectConfig
    ) => BackupServiceClient;
    /** The app's base, opened only when a backup is configured. */
    readonly base: () => Promise<BackupBase>;
    readonly deriveKey?: (
        password: string,
        params: BackupKeyParams
    ) => Promise<Buffer>;
    readonly newParams?: () => BackupKeyParams;
    readonly newDeviceId?: () => string;
    /** Each change of the status, for the windows. */
    readonly publish?: (status: FirebaseBackupStatus) => void;
    readonly log?: (message: string, error?: unknown) => void;
    /**
     * 3R-FIREBASE-HORS-LIGNE-ETAT: Electron's `net.isOnline()`, read by each
     * engine while it runs (`backup-network.ts`; stopped with it).
     */
    readonly isOnline?: () => boolean;
    /**
     * 3R-FIREBASE-HORLOGE: the engines read this PC's dates as Firebase's
     * (`BackupRunnerDeps.clockFromFirebase`); on unless `false` (the essays
     * that count each request).
     */
    readonly clockFromFirebase?: boolean;
    /**
     * Given to each engine (tests: short times; the app: its stream client,
     * 3R-FIREBASE-ECOUTE-DIRECT).
     */
    readonly runner?: BackupRunnerTunables;
    /** Given to each watch (tests: short times). */
    readonly watch?: Partial<
        Pick<
            BackupWatchDeps,
            'now' | 'setTimer' | 'clearTimer' | 'intervalMs' | 'settleMs'
        >
    >;
    /** The most the app's close waits for the last send. */
    readonly quitLimitMs?: number;
    /**
     * The most « Restaurer » waits for its read-back
     * (`BACKUP_RESTORE_ANSWER_LIMIT_MS`; tests: short).
     */
    readonly restoreLimitMs?: number;
}

interface Remembered {
    readonly apiKey: string;
    readonly databaseUrl: string;
    readonly email: string;
}

export class FirebaseBackupService {
    protected readonly deps: FirebaseBackupServiceDeps;
    protected known: Known = { settings: null, signedIn: false, hasKey: false };
    private knownRead = false;
    private remembered: Remembered | null = null;
    protected runner: FirebaseBackupRunner | null = null;
    private watch: BackupWatch | null = null;
    private starting: Promise<void> | null = null;
    /** When the engine's start (base, first read-back) began; `null`: overdue. */
    private launchedAt: number | null = null;
    /** The last start could not open the base: no engine until the next. */
    private baseFailed = false;
    /** Bumped at each stop: an engine made for an older one is dropped. */
    private generation = 0;
    /**
     * The sign-in, the « Restaurer » or the password change under way, one
     * at a time.
     */
    protected busy: 'connect' | 'restore' | 'password' | null = null;
    protected stopped = false;
    protected lastError: string | null = null;
    private lastSuccessAt: number | null = null;

    constructor(deps: FirebaseBackupServiceDeps) {
        this.deps = deps;
    }

    /**
     * The start of the app: an engine only when a backup is configured and
     * signed in; twice is once. Never throws.
     */
    start(): Promise<void> {
        if (this.stopped) return Promise.resolve();
        if (this.starting !== null) return this.starting;
        if (this.runner !== null) return Promise.resolve();
        this.refreshKnown();
        if (!this.ready()) {
            this.publish();
            return Promise.resolve();
        }
        this.baseFailed = false;
        this.launchedAt = Date.now();
        const starting = this.launch().finally(() => {
            if (this.starting === starting) this.starting = null;
        });
        this.starting = starting;
        return starting;
    }

    status(): FirebaseBackupStatus {
        // Asked before the start (the page opened early): the file says.
        if (!this.knownRead) this.refreshKnown();
        const known = this.known;
        const runner = this.runner?.status() ?? null;
        const shown = known.settings ?? this.remembered;
        return {
            configured:
                known.settings !== null && known.signedIn && known.hasKey,
            state: runner?.state ?? this.idleState(),
            lastSuccessAt: runner?.lastSuccessAt ?? this.lastSuccessAt,
            lastReadBackAt: runner?.lastReadBackAt,
            lastError: runner === null ? this.lastError : runner.lastError,
            apiKey: shown?.apiKey ?? null,
            databaseUrl: shown?.databaseUrl ?? null,
            email: shown?.email ?? null,
        };
    }

    /** Signs in (or makes the account), draws the key, then a new engine. */
    async connect(input: FirebaseBackupSignIn): Promise<FirebaseBackupAnswer> {
        if (this.busy !== null || this.stopped)
            return this.answer(this.busyCode());
        const apiKey = trimmed(input?.apiKey);
        const databaseUrl = trimmed(input?.databaseUrl);
        const email = trimmed(input?.email);
        const password =
            typeof input?.password === 'string' ? input.password : '';
        if (!apiKey || !databaseUrl || !email || !password)
            return this.answer('missing-fields');
        this.busy = 'connect';
        try {
            const client = this.deps.createClient({ apiKey, databaseUrl });
            const signed =
                input.create === true
                    ? await client.signUp(email, password)
                    : await client.signIn(email, password);
            const { key, session } = await obtainBackupKey({
                client,
                session: signed,
                password,
                deriveKey: this.deps.deriveKey,
                newParams: this.deps.newParams,
            });
            const deviceId =
                this.deps.store.read().settings?.deviceId ??
                (this.deps.newDeviceId ?? randomUUID)();
            // The old engine stops before the file changes: none of its
            // late sessions may land in the new configuration. Its state
            // is not pushed: it is the old file's (« Mot de passe à
            // retaper » over a sign-in that worked,
            // 3R-FIREBASE-CONNEXION-SANS-RELANCE); the answer, then the
            // new engine, say the new one.
            this.stopEngine(false);
            const written = this.deps.store.write({
                settings: { apiKey, databaseUrl, email, deviceId },
                session,
                key,
            });
            if (written !== 'saved') {
                if (written === 'no-secure-storage') this.deps.store.clear();
                this.refreshKnown();
                void this.start();
                return this.answer(
                    written === 'failed' ? 'local' : 'no-secure-storage'
                );
            }
            this.remembered = null;
            this.lastError = null;
            this.refreshKnown();
            void this.start();
            return this.answer(null);
        } catch (error) {
            if (codeOf(error) === 'local')
                this.deps.log?.(
                    'the Firebase sign-in failed on this PC',
                    error
                );
            return this.answer(codeOf(error));
        } finally {
            this.busy = null;
        }
    }

    /** The engine stopped, the session and the key forgotten; the queue stays. */
    async disconnect(): Promise<FirebaseBackupAnswer> {
        if (this.busy !== null) return this.answer(this.busyCode());
        const settings = this.known.settings ?? this.deps.store.read().settings;
        this.stopEngine(false);
        if (settings !== null)
            this.remembered = {
                apiKey: settings.apiKey,
                databaseUrl: settings.databaseUrl,
                email: settings.email,
            };
        const cleared = this.deps.store.clear();
        this.lastError = null;
        this.lastSuccessAt = null;
        this.refreshKnown();
        // Pushed once the file is gone: never the old file's state.
        this.publish();
        return this.answer(cleared ? null : 'local');
    }

    /**
     * « Restaurer depuis Firebase »: a new engine, whose start reads Firebase
     * back first; its answer within the limit, the read-back going on after
     * (3R-FIREBASE-RESTAURER-OCCUPE: never an endless « occupé »).
     */
    async restore(): Promise<FirebaseBackupAnswer> {
        if (this.stopped) return this.answer('busy');
        // A read-back under way (a 2nd click, the start's): said, one job.
        if (this.busy === 'restore' || this.readingBack())
            return this.answer('restoring');
        if (this.busy !== null) return this.answer('busy');
        this.refreshKnown();
        if (!this.ready()) return this.answer(this.notReadyCode());
        this.busy = 'restore';
        try {
            this.stopEngine();
            if (!(await settlesWithin(this.start(), this.restoreLimit()))) {
                // Overdue: the next « Restaurer » starts it over.
                this.launchedAt = null;
                return this.answer('restoring');
            }
            const status = this.status();
            if (status.state === 'ready' || status.state === 'sending')
                return this.answer(null);
            return this.answer(status.lastError ?? this.notReadyCode());
        } finally {
            this.busy = null;
        }
    }

    /**
     * « Envoyer maintenant »: the queue sent at once, bounded, the key read
     * in Firebase first (3R-FIREBASE-MDP-CHANGE-ENVOYE-F5: a password
     * changed on another PC is « Mot de passe à retaper », never « Envoyé »);
     * `'cancelled'` on « Annuler » (`cancelSend`).
     */
    async sendNow(): Promise<FirebaseBackupAnswer> {
        const runner = this.runner;
        if (runner === null || this.busy !== null)
            return this.answer(
                sendErrorOf(this.lastError ?? this.notReadyCode())
            );
        const result = await runner.sends.send();
        if (result === 'cancelled') return this.answer('cancelled');
        if (result !== null) return this.answer(sendErrorOf(result.error));
        const status = runner.status();
        // The wait passed while a send goes on: it ends on its own
        // (3R-FIREBASE-ENVOI-BLOQUE — never « démarre encore » then).
        if (status.state === 'sending') return this.answer('sending');
        return this.answer(sendErrorOf(status.lastError ?? 'not-ready'));
    }

    /**
     * « Annuler » while a send goes on (3R-FIREBASE-ANNULER-ENVOI-F5):
     * nothing more is written, the state is what it was before; the marks
     * left wait for the next send. `not-sending`: nothing was under way.
     */
    cancelSend(): FirebaseBackupAnswer {
        const stopped = this.runner?.sends.cancelSend() === true;
        return this.answer(stopped ? null : 'not-sending');
    }

    /**
     * The app closing: the last send — once `after` (the last positions
     * written by the other quit waits) is settled —, then the engine
     * stopped. Bounded from now: the close never waits more than the limit
     * for the backup. `null` when nothing runs (the close waits for nothing).
     */
    flushBeforeQuit(after: Promise<void> | null = null): Promise<void> | null {
        const runner = this.runner;
        if (runner === null) return null;
        this.watch?.stop();
        const limit = this.deps.quitLimitMs ?? BACKUP_FLUSH_LIMIT_MS;
        const sent = (after ?? Promise.resolve())
            .then(
                () => undefined,
                () => undefined
            )
            .then(() => runner.flushNow())
            .then(
                () => undefined,
                (error: unknown) =>
                    this.deps.log?.('the last send failed', error)
            );
        // The limit counts from now, as before: `settlesWithin` starts it here.
        return settlesWithin(sent, limit).then(() => this.stop());
    }

    /** An engine runs (configured and started). */
    isRunning(): boolean {
        return this.runner !== null;
    }

    /** Stopped for good (`stop()`, the quit's last send included). */
    isStopped(): boolean {
        return this.stopped;
    }

    /**
     * 3R-FIREBASE-RELIRE-COMPTE-NEUF: a catalog was saved — an account added
     * since the read-back has its branches read now. No engine: nothing.
     */
    catalogImported(): void {
        this.runner?.catalogImported();
    }

    /** An account was deleted: one brought back with its id is read again. */
    accountsRemoved(): void {
        this.runner?.accountsRemoved();
    }

    /** Final: the engine and the watch stopped; the queue stays on the disk. */
    stop(): void {
        this.stopped = true;
        this.stopEngine();
    }

    private ready(): boolean {
        const known = this.known;
        return known.settings !== null && known.signedIn && known.hasKey;
    }

    /** No engine yet: what is missing, else the read-back to come. */
    private idleState(): FirebaseBackupState {
        return idleStateOf(this.known, this.stopped || this.baseFailed);
    }

    private notReadyCode(): string {
        return notReadyCodeOf(this.known);
    }

    /**
     * `restoring` while a « Restaurer » runs (even once the service stopped);
     * `busy` for anything else: a sign-in, a password change, or the service
     * stopped. For the card.
     */
    protected busyCode(): string {
        return this.busy === 'restore' ? 'restoring' : 'busy';
    }

    /** The engine's start (base, first read-back) under way, not overdue. */
    private readingBack(): boolean {
        const at = this.launchedAt;
        if (this.starting === null || at === null) return false;
        return Date.now() - at < this.restoreLimit();
    }

    private restoreLimit(): number {
        return this.deps.restoreLimitMs ?? BACKUP_RESTORE_ANSWER_LIMIT_MS;
    }

    protected refreshKnown(): void {
        const config = this.deps.store.read();
        this.knownRead = true;
        this.known = {
            settings: config.settings,
            signedIn: config.session !== null,
            hasKey: config.key !== null,
        };
    }

    private async launch(): Promise<void> {
        const generation = this.generation;
        let base: BackupBase;
        try {
            base = await this.deps.base();
        } catch (error) {
            this.deps.log?.('the backup could not open the base', error);
            this.baseFailed = true;
            this.lastError = 'local';
            this.publish();
            return;
        }
        if (generation !== this.generation || this.stopped) return;
        const runner = this.makeRunner(base);
        this.runner = runner;
        this.watch = new BackupWatch({
            readMarks: (limit) => base.readMarks(limit),
            changed: () => runner.changed(),
            flushNow: () => runner.flushNow(),
            log: this.deps.log,
            ...this.deps.watch,
        });
        this.watch.start();
        await runner.start();
    }

    private makeRunner(base: BackupBase): FirebaseBackupRunner {
        const store = this.deps.store;
        const runner: FirebaseBackupRunner = new FirebaseBackupRunner({
            config: {
                read: () => store.read(),
                // A stopped engine's late session never lands in the file.
                saveSession: (session) =>
                    runner === this.runner
                        ? store.saveSession(session)
                        : 'failed',
            },
            createClient: (project) => this.deps.createClient(project),
            readMarks: (limit) => base.readMarks(limit),
            readItem: (mark) => base.readItem(mark),
            clearMarks: (marks) => base.clearMarks(marks),
            localAccountIds: () => base.localAccountIds(),
            localKeys: (kind) => base.localKeys?.(kind) ?? [],
            apply: (items, offsetMs) => base.apply(items, offsetMs),
            verify: (places, skipped) => base.verify?.(places, skipped) ?? 0,
            readBackHeard: base.readBackHeard,
            readBackSkip: (now) => base.readBackSkip?.(now) ?? [],
            isOnline: this.deps.isOnline,
            clockFromFirebase: this.deps.clockFromFirebase ?? true,
            log: this.deps.log,
            onStatus: () => {
                if (runner === this.runner) this.publish();
            },
            ...this.deps.runner,
        });
        return runner;
    }

    /** `publish`: `false` when the caller pushes once the file changed. */
    protected stopEngine(publish = true): void {
        this.generation++;
        this.starting = null;
        const runner = this.runner;
        const watch = this.watch;
        this.runner = null;
        this.watch = null;
        watch?.stop();
        if (runner !== null) {
            const last = runner.status();
            this.lastSuccessAt = last.lastSuccessAt ?? this.lastSuccessAt;
            this.lastError = last.lastError;
            runner.stop();
        }
        if (publish) this.publish();
    }

    protected answer(error: string | null): FirebaseBackupAnswer {
        return { ok: error === null, error, status: this.status() };
    }

    private publish(): void {
        if (this.deps.publish === undefined) return;
        try {
            this.deps.publish(this.status());
        } catch (error) {
            this.deps.log?.('the backup status could not be sent', error);
        }
    }
}
