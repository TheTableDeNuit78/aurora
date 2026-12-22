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
import type {
    BackupMark,
    BackupRestoreResult,
    RemoteBackupItem,
} from '@iptvnator/shared/database';
import type {
    FirebaseBackupAnswer,
    FirebaseBackupSignIn,
    FirebaseBackupState,
    FirebaseBackupStatus,
} from '@iptvnator/shared/interfaces';
import type {
    BackupConfig,
    BackupConfigWrite,
    BackupSettings,
} from './backup-config';
import { BackupCryptoError } from './backup-crypto';
import type { BackupKeyParams } from './backup-crypto';
import { obtainBackupKey } from './backup-key';
import { BACKUP_FLUSH_LIMIT_MS, FirebaseBackupRunner } from './backup-runner';
import type { BackupRunnerDeps } from './backup-runner';
import type { BackupRemotePlaces } from './backup-verify';
import { BackupWatch } from './backup-watch';
import type { BackupWatchDeps } from './backup-watch';
import { FirebaseBackupError } from './firebase-rest-client';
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
    clearMark(mark: BackupMark): Awaitable<boolean>;
    localAccountIds(): readonly string[];
    /** A `sealed` kind's keys on this PC (`readBackupKeys`). */
    localKeys?(kind: string): readonly string[];
    apply(items: readonly RemoteBackupItem[]): BackupRestoreResult;
    /**
     * The check after each read-back (`backup-verify.ts`), the branches not
     * read this time left out, then the date of the others: marks added.
     */
    verify?(places: BackupRemotePlaces, skipped: readonly string[]): number;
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

export type BackupServiceClient = Pick<
    FirebaseRestClient,
    'signIn' | 'signUp' | 'read' | 'update'
>;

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
    /** Given to each engine (tests: short times). */
    readonly runner?: Partial<
        Pick<
            BackupRunnerDeps,
            | 'now'
            | 'setTimer'
            | 'clearTimer'
            | 'intervalMs'
            | 'retryFirstMs'
            | 'retryMaxMs'
            | 'flushLimitMs'
        >
    >;
    /** Given to each watch (tests: short times). */
    readonly watch?: Partial<
        Pick<
            BackupWatchDeps,
            'now' | 'setTimer' | 'clearTimer' | 'intervalMs' | 'settleMs'
        >
    >;
    /** The most the app's close waits for the last send. */
    readonly quitLimitMs?: number;
}

/** What is known of the backup without its secrets. */
interface Known {
    readonly settings: BackupSettings | null;
    readonly signedIn: boolean;
    readonly hasKey: boolean;
}

interface Remembered {
    readonly apiKey: string;
    readonly databaseUrl: string;
    readonly email: string;
}

function trimmed(value: unknown): string {
    return typeof value === 'string' ? value.trim() : '';
}

/** The error's code for the page; never its message (it may hold a token). */
function codeOf(error: unknown): string {
    if (error instanceof FirebaseBackupError) return error.code;
    if (error instanceof BackupCryptoError) return error.code;
    return 'local';
}

export class FirebaseBackupService {
    private readonly deps: FirebaseBackupServiceDeps;
    private known: Known = { settings: null, signedIn: false, hasKey: false };
    private knownRead = false;
    private remembered: Remembered | null = null;
    private runner: FirebaseBackupRunner | null = null;
    private watch: BackupWatch | null = null;
    private starting: Promise<void> | null = null;
    /** Bumped at each stop: an engine made for an older one is dropped. */
    private generation = 0;
    private busy = false;
    private stopped = false;
    private lastError: string | null = null;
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
            lastError: runner === null ? this.lastError : runner.lastError,
            apiKey: shown?.apiKey ?? null,
            databaseUrl: shown?.databaseUrl ?? null,
            email: shown?.email ?? null,
        };
    }

    /** Signs in (or makes the account), draws the key, then a new engine. */
    async connect(input: FirebaseBackupSignIn): Promise<FirebaseBackupAnswer> {
        if (this.busy || this.stopped) return this.answer('busy');
        const apiKey = trimmed(input?.apiKey);
        const databaseUrl = trimmed(input?.databaseUrl);
        const email = trimmed(input?.email);
        const password =
            typeof input?.password === 'string' ? input.password : '';
        if (!apiKey || !databaseUrl || !email || !password)
            return this.answer('missing-fields');
        this.busy = true;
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
            // late sessions may land in the new configuration.
            this.stopEngine();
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
            this.busy = false;
        }
    }

    /** The engine stopped, the session and the key forgotten; the queue stays. */
    async disconnect(): Promise<FirebaseBackupAnswer> {
        if (this.busy) return this.answer('busy');
        const settings = this.known.settings ?? this.deps.store.read().settings;
        this.stopEngine();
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
        return this.answer(cleared ? null : 'local');
    }

    /** « Restaurer depuis Firebase »: a new engine, whose start reads Firebase back first. */
    async restore(): Promise<FirebaseBackupAnswer> {
        if (this.busy || this.stopped) return this.answer('busy');
        this.refreshKnown();
        if (!this.ready()) return this.answer(this.notReadyCode());
        this.busy = true;
        try {
            this.stopEngine();
            await this.start();
            const status = this.status();
            if (status.state === 'ready' || status.state === 'sending')
                return this.answer(null);
            return this.answer(status.lastError ?? this.notReadyCode());
        } finally {
            this.busy = false;
        }
    }

    /** « Envoyer maintenant »: the queue sent at once, bounded. */
    async sendNow(): Promise<FirebaseBackupAnswer> {
        const runner = this.runner;
        if (runner === null || this.busy)
            return this.answer(this.lastError ?? this.notReadyCode());
        const result = await runner.flushNow();
        if (result !== null) return this.answer(result.error);
        const status = runner.status();
        // The wait passed while a send goes on: it ends on its own
        // (3R-FIREBASE-ENVOI-BLOQUE — never « démarre encore » then).
        if (status.state === 'sending') return this.answer('sending');
        return this.answer(status.lastError ?? 'not-ready');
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
        let timer: ReturnType<typeof setTimeout> | null = null;
        const bound = new Promise<void>((resolve) => {
            timer = setTimeout(resolve, limit);
            (timer as { unref?: () => void }).unref?.();
        });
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
        return Promise.race([sent, bound]).then(() => {
            if (timer !== null) clearTimeout(timer);
            this.stop();
        });
    }

    /** An engine runs (configured and started). */
    isRunning(): boolean {
        return this.runner !== null;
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

    private idleState(): FirebaseBackupState {
        const known = this.known;
        if (known.settings === null) return 'off';
        if (!known.signedIn) return 'needs-sign-in';
        if (!known.hasKey) return 'needs-backup-key';
        return 'off';
    }

    private notReadyCode(): string {
        const state = this.idleState();
        if (this.known.settings === null) return 'not-configured';
        return state === 'off' ? 'not-ready' : state;
    }

    private refreshKnown(): void {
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
            clearMark: (mark) => base.clearMark(mark),
            localAccountIds: () => base.localAccountIds(),
            localKeys: (kind) => base.localKeys?.(kind) ?? [],
            apply: (items) => base.apply(items),
            verify: (places, skipped) => base.verify?.(places, skipped) ?? 0,
            readBackSkip: (now) => base.readBackSkip?.(now) ?? [],
            isOnline: this.deps.isOnline,
            log: this.deps.log,
            onStatus: () => {
                if (runner === this.runner) this.publish();
            },
            ...this.deps.runner,
        });
        return runner;
    }

    private stopEngine(): void {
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
        this.publish();
    }

    private answer(error: string | null): FirebaseBackupAnswer {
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
