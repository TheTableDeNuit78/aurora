/**
 * The engine's side of the listening (3R-FIREBASE-ECOUTE-DIRECT), kept out
 * of `backup-runner.ts` (its 400 lines): listening only while the engine is
 * `ready` — after its read-back, never while it signs in, asks for the key,
 * reads back or is off — paused offline, opened again online, with the
 * settings and the key its start read. Without `createListenClient`, no
 * listening (the essays that do not ask for it are untouched).
 *
 * And the engine's client guard, moved here for the same lines: once the
 * engine stopped, no request leaves.
 *
 * 3R-FIREBASE-ECOUTE-SANS-DOUBLE: the trees each read-back applied (the
 * start's, an account added's) go to the listening, so its streams' first
 * `put` (the same trees) applies none of them a second time.
 *
 * The mobile app, 5.1: and what his devices play now (`backup-live.ts`), said
 * and heard for as long as the listening lives.
 */
import { readBackOnce } from './backup-account-reread';
import type {
    AccountRereads,
    BackupReadBack,
    ReadBackDeps,
} from './backup-account-reread';
import type { BackupSettings } from './backup-config';
import { BACKUP_LISTENED_KINDS, BackupListen } from './backup-listen';
import { BackupLive } from './backup-live';
import type {
    BackupClient,
    BackupRunnerDeps,
    BackupRunnerState,
} from './backup-runner-types';
import { backupBranch } from './backup-sender';
import type { BackupSendErrorCode } from './backup-sender';
import { FirebaseBackupError } from './firebase-rest-client';
import type { FirebaseSession } from './firebase-rest-client';
import type { BackupListenClient } from './firebase-stream-client';

/** What a read-back asks of Firebase (`readBackOnce`'s client). */
export type BackupReadClient = Pick<BackupClient, 'read' | 'readBytes'>;

/** The branches listened to: only their trees are kept from a read-back. */
const LISTENED_BRANCHES: readonly string[] = BACKUP_LISTENED_KINDS.map(
    (kind) => backupBranch(kind) ?? ''
).filter((name) => name !== '');

export interface BackupListeningHost {
    /** The engine's dependencies (read when a listening starts). */
    readonly deps: () => BackupRunnerDeps;
    readonly session: () => FirebaseSession;
    readonly keepSession: (session: FirebaseSession) => void;
    /**
     * 3R-FIREBASE-HORLOGE: the gap of this PC's clock to Firebase's
     * (`backup-clock.ts`), read at each change heard; absent: 0.
     */
    readonly clockOffset?: () => number;
    /** The reads of the accounts new on this PC (`backup-account-reread.ts`). */
    readonly rereads: Pick<AccountRereads, 'removed' | 'check'>;
    /** A refusal only signing in again can end. */
    readonly refused: (error: BackupSendErrorCode) => void;
    /** The engine's own view of the network (its `offline`). */
    readonly online: () => boolean;
    /**
     * 3R-FIREBASE-MDP-CHANGE-ENVOYE-F5: a change heard did not open — the
     * engine reads the key's check; changed: « Mot de passe à retaper ».
     */
    readonly keyUnreadable?: () => Promise<void>;
}

export class BackupListening {
    private readonly host: BackupListeningHost;
    private listen: BackupListen | null = null;
    private live: BackupLive | null = null;
    private settings: BackupSettings | null = null;
    private key: Buffer | null = null;
    /** The trees a read-back applied while no listening ran, by branch. */
    private known = new Map<string, unknown>();
    /** A read of the key's check under way: a burst of changes asks once. */
    private checkingKey = false;

    constructor(host: BackupListeningHost) {
        this.host = host;
    }

    /** Listening now (the essays look). */
    get listening(): BackupListen | null {
        return this.listen;
    }

    /** The settings and the key the engine's start read. */
    use(settings: BackupSettings, key: Buffer): void {
        this.settings = settings;
        this.key = key;
    }

    /** Each state of the engine: listening only while `ready`. */
    state(state: BackupRunnerState): void {
        if (state !== 'ready') {
            this.listen?.stop();
            this.listen = null;
            this.live?.stop();
            this.live = null;
            // Never kept past a start that did not end `ready`.
            this.known.clear();
            return;
        }
        if (this.listen === null) this.listen = this.make();
        if (this.host.online()) this.network(true);
    }

    /** Offline: every stream closed; back: opened again (their read-back). */
    network(online: boolean): void {
        for (const heard of [this.listen, this.live])
            if (online) heard?.start();
            else heard?.pause();
    }

    /** 3R-FIREBASE-ENVOI-SANS-ECRASER: the newest date heard at a place. */
    newestAt(path: string): number | undefined {
        return this.listen?.catchUp.newestAt(path);
    }

    /** `BackupListen.caughtUp`; at once without a listening. */
    caughtUp(): Promise<void> {
        return this.listen?.caughtUp() ?? Promise.resolve();
    }

    /**
     * One read-back (`readBackOnce`, the engine's) through a client that
     * keeps each listened branch it read. All read and applied, the engine
     * running: the trees go to the listening — now, or once made. A
     * read-back that failed or was cut gives nothing: the first `put`
     * applies all, as before.
     */
    async readBack(deps: ReadBackDeps): Promise<BackupReadBack> {
        const trees = new Map<string, unknown>();
        const client = deps.client;
        const keeping: BackupReadClient | null =
            client === null
                ? null
                : {
                      read: <T = unknown>(
                          session: FirebaseSession,
                          path: readonly string[]
                      ) =>
                          client.read<T>(session, path).then((reply) => {
                              if (
                                  path.length === 3 &&
                                  LISTENED_BRANCHES.indexOf(path[2]) >= 0
                              )
                                  trees.set(path[2], reply.value);
                              return reply;
                          }),
                      // The titles heard: never listened to, nothing kept.
                      readBytes: client.readBytes?.bind(client),
                  };
        const read = await readBackOnce({ ...deps, client: keeping });
        if (read.error !== null || deps.stopped()) return read;
        if (this.host.deps().createListenClient === undefined) return read;
        for (const [name, tree] of trees) {
            if (this.listen !== null) this.listen.known(name, tree);
            else this.known.set(name, tree);
        }
        return read;
    }

    private make(): BackupListen | null {
        // Given to this listening, or dropped: never kept for a later one.
        const known = this.known;
        this.known = new Map<string, unknown>();
        const deps = this.host.deps();
        const create = deps.createListenClient;
        const settings = this.settings;
        const key = this.key;
        if (create === undefined || settings === null || key === null)
            return null;
        const log = (message: string, error?: unknown): void => {
            try {
                deps.log?.(`Firebase backup: ${message}`, error);
            } catch {
                // The log must never stop the backup.
            }
        };
        let client: BackupListenClient;
        try {
            client = create({
                apiKey: settings.apiKey,
                databaseUrl: settings.databaseUrl,
            });
        } catch (error) {
            log('the listening could not be made', error);
            return null;
        }
        const rereads = this.host.rereads;
        // 3R-FIREBASE-ENVOI-COURSE: the client that puts a newest place back,
        // made at the first one (most listenings never need it). A stopped
        // listening sends nothing (`BackupNewest`'s `live`).
        let writer: BackupClient | null = null;
        const update: BackupClient['update'] = (...args) => {
            if (writer === null)
                writer = deps.createClient({
                    apiKey: settings.apiKey,
                    databaseUrl: settings.databaseUrl,
                });
            return writer.update(...args);
        };
        const both = {
            client,
            session: this.host.session,
            keepSession: this.host.keepSession,
            deviceId: settings.deviceId,
            key,
            update,
            now: deps.now,
            setTimer: deps.setTimer,
            clearTimer: deps.clearTimer,
            log,
        };
        if (deps.live !== undefined && this.live === null)
            this.live = new BackupLive({
                ...both,
                port: deps.live,
                clockOffset: () => this.host.clockOffset?.() ?? 0,
            });
        const listen = new BackupListen({
            ...both,
            localAccountIds: deps.localAccountIds,
            localKeys: deps.localKeys,
            apply: (items) => deps.apply(items, this.host.clockOffset?.() ?? 0),
            accountsTaken: () => {
                rereads.removed();
                void rereads.check();
            },
            refused: (code) => {
                this.listen = null;
                this.host.refused(code);
            },
            unreadable: () => this.checkKey(log),
            catchUpMs: deps.catchUpMs,
        });
        // Before its first stream: what the start's read-back applied.
        for (const [name, tree] of known) listen.known(name, tree);
        return listen;
    }

    /**
     * 3R-FIREBASE-MDP-CHANGE-ENVOYE-F5 (Hugo, 8 Dec 2026: « j'ai dû
     * redémarrer et taper le nouveau mdp »): another PC sealed with a new
     * key, heard here — the engine reads the check now, not at its next
     * start. One read at a time: the changes a new password reseals all
     * come at once.
     */
    private checkKey(log: (message: string, error?: unknown) => void): void {
        const check = this.host.keyUnreadable;
        if (check === undefined || this.checkingKey) return;
        this.checkingKey = true;
        const done = (): void => {
            this.checkingKey = false;
        };
        check().then(done, (error: unknown) => {
            done();
            log('the key could not be checked', error);
        });
    }
}

/** A client whose requests are refused once stopped: nothing leaves after. */
export function guardedClient(
    client: BackupClient,
    stopped: () => boolean
): BackupClient {
    const refuse = (): Promise<never> =>
        Promise.reject(new FirebaseBackupError('offline'));
    const readBytes = client.readBytes?.bind(client);
    return {
        read: <T = unknown>(
            session: FirebaseSession,
            path: readonly string[]
        ) => (stopped() ? refuse() : client.read<T>(session, path)),
        readBytes: readBytes
            ? (...args: Parameters<typeof readBytes>) =>
                  stopped() ? refuse() : readBytes(...args)
            : undefined,
        update: (...args: Parameters<BackupClient['update']>) =>
            stopped() ? refuse() : client.update(...args),
    };
}
