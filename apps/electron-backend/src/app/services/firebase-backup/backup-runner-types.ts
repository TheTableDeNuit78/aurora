/**
 * The Firebase backup engine's types (`backup-runner.ts`, which exports them
 * too): its states, its status for the Settings page, and its dependencies.
 * Kept apart so the engine stays within the lines a file may hold.
 */
import type {
    BackupMark,
    BackupRestoreResult,
    RemoteBackupItem,
} from '@iptvnator/shared/database';
import type { BackupConfig } from './backup-config';
import type { HeardReadBackReply } from './backup-heard-apart';
import type { BackupLivePort } from './backup-live';
import type { BackupRestoreErrorCode } from './backup-restore';
import type { BackupTies } from './backup-restore-children';
import type { BackupSendErrorCode } from './backup-sender';
import type { BackupRemotePlaces } from './backup-verify';
import type {
    FirebaseProjectConfig,
    FirebaseRestClient,
    FirebaseSession,
} from './firebase-rest-client';
import type { BackupListenClient } from './firebase-stream-client';

type Awaitable<T> = T | Promise<T>;
export type BackupClient = Pick<FirebaseRestClient, 'read' | 'update'> &
    Partial<Pick<FirebaseRestClient, 'readBytes'>>;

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
    /** The last read-back that worked (never a send); absent before one. */
    readonly lastReadBackAt?: number;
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
    readonly clearMarks: (marks: readonly BackupMark[]) => Awaitable<unknown>;
    readonly localAccountIds: () => readonly string[];
    /** A `sealed` kind's keys on this PC (`readBackupKeys`). */
    readonly localKeys?: (kind: string) => readonly string[];
    /**
     * 3R-FIREBASE-HORLOGE (C409 B): this PC's dates read as Firebase's —
     * its clock's gap measured at each read-back, each return of the network
     * and every 6 h (`backup-clock.ts`). The service turns it on; off, the
     * gap stays 0 (the essays that count each request).
     */
    readonly clockFromFirebase?: boolean;
    /**
     * 3R-FIREBASE-HORLOGE: `localClockOffsetMs`, the gap of this PC's clock
     * to Firebase's (`backup-clock.ts`), added to its marks' dates before
     * they are compared with a remote one; absent: 0.
     */
    readonly apply: (
        items: readonly RemoteBackupItem[],
        localClockOffsetMs?: number
    ) => BackupRestoreResult;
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
     * 5-RELECTURE-TITRES-ECOUTES-F3: the titles heard of a read-back, applied,
     * checked and dated in one go, away from this process
     * (`backup-heard-apart.ts`). Absent: with the rest, by `apply` then
     * `verify`.
     */
    readonly readBackHeard?: (
        json: Uint8Array,
        ties: BackupTies,
        localClockOffsetMs: number
    ) => Promise<HeardReadBackReply>;
    /**
     * The branches not due this time (C298 b, `backupKindsNotDue`): neither
     * read back nor checked. A failure here: every branch is read.
     */
    readonly readBackSkip?: (now: number) => readonly string[];
    /**
     * 3R-FIREBASE-HORS-LIGNE-ETAT: Electron's `net.isOnline()` (`false` =
     * surely offline), read every 5 s while the engine runs
     * (`backup-network.ts`). Absent: the network is never looked at.
     */
    readonly isOnline?: () => boolean;
    /**
     * 3R-FIREBASE-ECOUTE-DIRECT: a stream client for the project
     * (`new FirebaseStreamClient(project)`). While `ready`, what another PC
     * changes is heard and taken (`backup-listen.ts`). Absent: no listening.
     */
    readonly createListenClient?: (
        project: FirebaseProjectConfig
    ) => BackupListenClient;
    /**
     * The mobile app, 5.1: what this PC plays, said to his other devices, and
     * theirs heard, by one stream more (`backup-live.ts`). Absent, or without
     * `createListenClient`: neither.
     */
    readonly live?: BackupLivePort;
    readonly now?: () => number;
    readonly setTimer?: (run: () => void, ms: number) => unknown;
    readonly clearTimer?: (timer: unknown) => void;
    /** `BackupSchedule`'s, and the read-back's retries. */
    readonly intervalMs?: number;
    readonly retryFirstMs?: number;
    readonly retryMaxMs?: number;
    /** `flushNow` gives the hand back after this, sent or not. */
    readonly flushLimitMs?: number;
    /** A send waits this long at most for the listening to catch up. */
    readonly catchUpMs?: number;
    /** The app's log: never a token, a key or a password. */
    readonly log?: (message: string, error?: unknown) => void;
    /** Each change of `status()`, for the Settings page. */
    readonly onStatus?: (status: BackupRunnerStatus) => void;
}

/**
 * What the service gives each engine (`FirebaseBackupServiceDeps.runner`):
 * the tests, short times; the app, its stream client (3R-FIREBASE-ECOUTE-
 * DIRECT: without it, the listening never opens).
 */
export type BackupRunnerTunables = Partial<
    Pick<
        BackupRunnerDeps,
        | 'now'
        | 'setTimer'
        | 'clearTimer'
        | 'intervalMs'
        | 'retryFirstMs'
        | 'retryMaxMs'
        | 'flushLimitMs'
        | 'createListenClient'
        | 'live'
    >
>;
