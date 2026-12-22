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
import { AccountRereads } from './backup-account-reread';
import type { BackupReadBack } from './backup-account-reread';
import { BackupClock } from './backup-clock';
import type { BackupConfig } from './backup-config';
import { BackupKeyGuard } from './backup-key';
import { BackupListening, guardedClient } from './backup-listen-runner';
import { BackupNetwork } from './backup-network';
import { BackupManualSends } from './backup-manual-send';
import { needsBackupKey } from './backup-restore';
import { BackupRestoreRetry } from './backup-restore-retry';
import type {
    BackupClient,
    BackupRunnerDeps,
    BackupRunnerState,
    BackupRunnerStatus,
} from './backup-runner-types';
import { BackupSchedule } from './backup-schedule';
import { needsSignIn, sendBackupMarks } from './backup-sender';
import type { BackupSendResult } from './backup-sender';
import type { BackupRemotePlaces } from './backup-verify';
import type { FirebaseSession } from './firebase-rest-client';

// The types live apart (`backup-runner-types.ts`); importers keep this path.
export type {
    BackupRunnerDeps,
    BackupRunnerState,
    BackupRunnerStatus,
} from './backup-runner-types';

/** How long the app's closing waits for the last send, by default. */
export const BACKUP_FLUSH_LIMIT_MS = 5_000;

const NOT_CONFIGURED: BackupConfig = {
    settings: null,
    session: null,
    key: null,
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
    /** 3R-FIREBASE-ANCIENNE-CLE-ECRIT: the key tested before each send. */
    private keyGuard: BackupKeyGuard | null = null;
    private deviceId = '';
    private schedule: BackupSchedule | null = null;
    /** The start's read-back again after a failure, later and later. */
    private readonly retry = new BackupRestoreRetry({
        run: () => void this.restoreThenSchedule(),
        setTimer: (run, ms) => this.setTimer(run, ms),
        clearTimer: (timer) => this.clearTimer(timer),
        firstMs: () => this.deps.retryFirstMs,
        maxMs: () => this.deps.retryMaxMs,
    });
    /**
     * Each send's stop, `flushNow()`, and « Envoyer maintenant » with its
     * « Annuler » for the service (`backup-manual-send.ts`).
     */
    readonly sends = new BackupManualSends({
        schedule: () => (this.stopped ? null : this.schedule),
        limitMs: () => this.deps.flushLimitMs ?? BACKUP_FLUSH_LIMIT_MS,
        setTimer: (run, ms) => this.setTimer(run, ms),
        clearTimer: (timer) => this.clearTimer(timer),
        publish: () => this.publish(),
    });
    /** 3R-FIREBASE-HORS-LIGNE-ETAT: the network seen lost (a send that works lowers it). */
    private offline = false;
    /** The network's watch while this engine runs; none without `isOnline`. */
    private readonly network: BackupNetwork | null;

    private state: BackupRunnerState = 'off';
    private lastSuccessAt: number | null = null;
    private lastError: BackupRunnerStatus['lastError'] = null;

    /** 3R-FIREBASE-RELIRE-COMPTE-NEUF: the accounts read back; one added, read. */
    private readonly rereads = new AccountRereads({
        state: () => this.state,
        localAccountIds: () => this.deps.localAccountIds(),
        readBack: (skipped) => this.readBack(skipped),
        took: (places, skipped) => {
            this.verify(places, skipped);
            this.success();
        },
        log: (message, error) => this.log(message, error),
    });

    /** 3R-FIREBASE-HORLOGE (C409 B): this PC's dates read as Firebase's. */
    private readonly clock = new BackupClock({
        now: () => this.now(),
        log: (message, error) => this.log(message, error),
        // Stopped, or off (the essays that count each request): none.
        client: () =>
            this.stopped || !this.deps.clockFromFirebase ? null : this.client,
        session: () => this.currentSession(),
        onSession: (session) => this.keepSession(session),
        deviceId: () => this.deviceId,
    });

    /** 3R-FIREBASE-ECOUTE-DIRECT: another PC's changes, heard while `ready`. */
    private readonly listening = new BackupListening({
        deps: () => this.deps,
        session: () => this.currentSession(),
        keepSession: (session) => this.keepSession(session),
        clockOffset: () => this.clock.offsetMs,
        rereads: this.rereads,
        refused: (error) =>
            this.onResult({ sent: 0, skipped: 0, left: true, error }),
        online: () => !this.offline,
        // 3R-FIREBASE-MDP-CHANGE-ENVOYE-F5: heard sealed with another key —
        // the check read now; changed: « Mot de passe à retaper », no restart.
        keyUnreadable: async () => {
            const error = await this.keyAtStart();
            if (error !== null && this.state === 'ready')
                this.onResult({ sent: 0, skipped: 0, left: true, error });
        },
    });

    constructor(deps: BackupRunnerDeps) {
        this.deps = deps;
        this.now = deps.now ?? Date.now;
        this.setTimer = deps.setTimer ?? ((run, ms) => setTimeout(run, ms));
        this.clearTimer =
            deps.clearTimer ??
            ((timer) => clearTimeout(timer as ReturnType<typeof setTimeout>));
        this.network =
            deps.isOnline === undefined
                ? null
                : new BackupNetwork({
                      isOnline: deps.isOnline,
                      onChange: (online) => this.networkChanged(online),
                      setTimer: deps.setTimer,
                      clearTimer: deps.clearTimer,
                      log: (message, error) => this.log(message, error),
                  });
    }

    status(): BackupRunnerStatus {
        // « Annuler » asked: back to what it was at once, its last request
        // in flight or not.
        const state = this.sends.shown(this.state);
        // Offline, said at once; never over a sign-in or a key asked for.
        const offline =
            this.offline &&
            (this.state === 'ready' || this.state === 'restoring');
        return {
            state,
            lastSuccessAt: this.lastSuccessAt,
            lastError: offline ? 'offline' : this.lastError,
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
    flushNow(): Promise<BackupSendResult | null> {
        return this.sends.flush();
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

    /**
     * 3R-FIREBASE-RELIRE-COMPTE-NEUF: a catalog was saved. An account new
     * since the last read-back has the branches kept under an account read
     * now (`backup-account-reread.ts`); none: nothing is asked of Firebase.
     */
    catalogImported(): void {
        void this.rereads.check();
    }

    /** An account was deleted: one brought back with its id is read again. */
    accountsRemoved(): void {
        this.rereads.removed();
    }

    /** Nothing more leaves; a request already sent ends on its own. */
    stop(): void {
        if (this.stopped) return;
        this.stopped = true;
        this.network?.stop();
        this.retry.cancel();
        // A send under way writes nothing more (the app closing too).
        this.sends.cancel();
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
        this.listening.use(settings, config.key);
        try {
            this.client = guardedClient(
                this.deps.createClient({
                    apiKey: settings.apiKey,
                    databaseUrl: settings.databaseUrl,
                }),
                () => this.stopped
            );
        } catch (error) {
            this.log('the Firebase client could not be made', error);
            this.lastError = 'not-configured';
            this.setState('off');
            return;
        }
        this.keyGuard = new BackupKeyGuard(this.client, config.key, this.now);
        this.network?.start();
        await this.restoreThenSchedule();
    }

    /** The read-back first; only then the sends (never an old value over a newer one). */
    private async restoreThenSchedule(): Promise<void> {
        this.retry.cancel();
        const client = this.client;
        const key = this.key;
        if (this.stopped || client === null || key === null) return;
        this.setState('restoring');
        let skipped: readonly string[] = [];
        try {
            skipped = this.deps.readBackSkip?.(this.now()) ?? [];
        } catch (failure) {
            this.log('the branches due could not be read on this PC', failure);
        }
        // The clock's gap, beside the reads: waited for before applying.
        void this.clock.measure();
        const read = await this.readBack(skipped);
        // Read back: the key tested too (3R-FIREBASE-ANCIENNE-CLE-ECRIT).
        const error = read.error ?? (await this.keyAtStart());
        if (this.stopped) return;
        if (error === null) {
            this.retry.succeeded();
            this.verify(read.places, skipped);
            this.rereads.tookAll(read.accounts);
            // One status only: « ready » (startSchedule), never a 2nd « restoring ».
            this.lastSuccessAt = this.now();
            this.lastError = null;
            this.offline = false;
            this.startSchedule();
            // An account added during this read-back, after its items were tied.
            this.rereads.resume();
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
        this.setState('restoring');
        this.retry.failed();
    }

    /**
     * 3R-FIREBASE-ANCIENNE-CLE-ECRIT: once read back, the key tested against
     * the check (a sealed item to open may have said nothing). Changed on
     * another PC: `'unreadable'` — « Mot de passe à retaper » now, nothing
     * sent. Not read (no network): each send reads it before writing.
     */
    private async keyAtStart(): Promise<'unreadable' | null> {
        const verdict = await this.keyGuard?.atStart(this.currentSession());
        if (!verdict) return null;
        if (verdict.session !== this.session) this.keepSession(verdict.session);
        if (verdict.right === true) return null;
        this.log('the backup key changed elsewhere: nothing sent');
        return 'unreadable';
    }

    /**
     * One read-back (`readBackOnce`), never throwing; nothing written once
     * stopped. What it applied, the listening applies no more
     * (3R-FIREBASE-ECOUTE-SANS-DOUBLE).
     */
    private readBack(skipped: readonly string[]): Promise<BackupReadBack> {
        return this.listening.readBack({
            client: this.client,
            key: this.key,
            session: this.currentSession(),
            onSession: (session) => this.keepSession(session),
            localAccountIds: this.deps.localAccountIds,
            localKeys: this.deps.localKeys,
            skipKinds: skipped,
            // 3R-FIREBASE-HORLOGE: a measure under way ends first.
            beforeApply: () => this.clock.settled(),
            apply: (items) => this.deps.apply(items, this.clock.offsetMs),
            stopped: () => this.stopped,
            log: (message, error) => this.log(message, error),
        });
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
                // Never with a read of an account added (`aroundSend`).
                send: () => this.rereads.aroundSend(() => this.sendOnce()),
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
        const guard = this.keyGuard;
        if (this.stopped || client === null || key === null || guard === null)
            return { sent: 0, skipped: 0, left: true, error: 'offline' };
        const turn = this.sends.begin();
        this.publish();
        // A gap measured hours ago: measured again beside this send.
        if (this.clock.stale()) void this.clock.measure();
        try {
            return await sendBackupMarks({
                client,
                session: this.currentSession(),
                onSession: (session) => this.keepSession(session),
                // Never a write sealed with a key changed on another PC.
                checkKey: (session, sealed) => guard.check(session, sealed),
                checkFirst: turn.checkFirst,
                stopped: () => turn.stopped() || this.stopped,
                key,
                deviceId: this.deviceId,
                clockOffsetMs: this.clock.offsetMs,
                readMarks: this.deps.readMarks,
                readItem: this.deps.readItem,
                clearMark: this.deps.clearMark,
                // 3R-FIREBASE-ENVOI-SANS-ECRASER: never over a newer change.
                heard: this.listening,
                onLocalError: (failure) =>
                    this.log('a send failed on this PC', failure),
            });
        } finally {
            turn.end();
            this.publish();
        }
    }

    private onResult(result: BackupSendResult): void {
        if (this.stopped) return;
        // « Annuler »: never a success; what is left leaves with the next send.
        if (result.cancelled === true) return;
        if (result.error === null) {
            this.success();
            return;
        }
        this.lastError = result.error;
        // The key changed on another PC: his new password; the schedule waits.
        if (needsBackupKey(result.error)) this.setState('needs-backup-key');
        else if (needsSignIn(result.error)) this.setState('needs-sign-in');
        else this.publish();
    }

    /**
     * 3R-FIREBASE-HORS-LIGNE-ETAT: the network seen lost or back
     * (`backup-network.ts`). Lost: the status says it now; nothing is sent
     * nor dropped, the marks wait in the base. Back: a retry planned after a
     * failure (the start's read-back, or a send) leaves now, once.
     */
    private networkChanged(online: boolean): void {
        if (this.stopped) return;
        this.offline = !online;
        this.publish();
        this.listening.network(online);
        if (!online || this.retry.now()) return;
        // 3R-FIREBASE-HORLOGE: back (a PC woken up, its clock reset), measured.
        if (this.state === 'ready') void this.clock.measure();
        this.schedule?.retryNow();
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
        // What reached Firebase proves the network, whatever was read of it.
        this.offline = false;
        this.publish();
    }

    private setState(state: BackupRunnerState): void {
        this.state = state;
        // Listening only while `ready`: never signing in, nor off.
        this.listening.state(state);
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
