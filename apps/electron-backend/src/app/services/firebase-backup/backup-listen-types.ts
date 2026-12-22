/**
 * The Firebase listening's dependencies (`backup-listen.ts`, which exports
 * them too). Kept apart so the listening stays within the lines a file may
 * hold, as the engine's (`backup-runner-types.ts`).
 */
import type {
    BackupRestoreResult,
    RemoteBackupItem,
} from '@iptvnator/shared/database';
import type { BackupWrite } from './backup-listen-newest';
import type { BackupSendErrorCode } from './backup-sender';
import type { FirebaseSession } from './firebase-rest-client';
import type { BackupListenClient } from './firebase-stream-client';

export interface BackupListenDeps {
    readonly client: BackupListenClient;
    /** The engine's session now (its sends renew it too). */
    readonly session: () => FirebaseSession;
    /** A session this listening renewed, for the engine to keep. */
    readonly keepSession: (session: FirebaseSession) => void;
    /** This PC: what it sent is never applied again. */
    readonly deviceId: string;
    readonly key: Buffer;
    readonly localAccountIds: () => readonly string[];
    readonly localKeys?: (kind: string) => readonly string[];
    /** `applyBackupItems` on the app's base, as at a start. */
    readonly apply: (items: readonly RemoteBackupItem[]) => BackupRestoreResult;
    /** Accounts added or deleted here: the engine reads their branches. */
    readonly accountsTaken?: () => void;
    /** A refusal only signing in again can end: the listening stopped. */
    readonly refused: (code: BackupSendErrorCode) => void;
    /**
     * 3R-FIREBASE-MDP-CHANGE-ENVOYE-F5: a change heard that this key does
     * not open — the password changed on another PC, maybe: the engine
     * reads the key's check. None: ignored, as before.
     */
    readonly unreadable?: () => void;
    /**
     * 3R-FIREBASE-ENVOI-COURSE: one write under `users/<uid>`, to put the
     * newest place back over an older one that landed after it; none:
     * nothing is put back.
     */
    readonly update?: BackupWrite;
    /** The kinds listened to; `BACKUP_LISTENED_KINDS` by default. */
    readonly kinds?: readonly string[];
    readonly now?: () => number;
    readonly setTimer?: (run: () => void, ms: number) => unknown;
    readonly clearTimer?: (timer: unknown) => void;
    readonly retryFirstMs?: number;
    readonly retryMaxMs?: number;
    readonly idleMs?: number;
    readonly stableMs?: number;
    /** A stream holds the sends this long after it opened, at most. */
    readonly catchUpMs?: number;
    /** The app's log: never a token, a key or an address. */
    readonly log?: (message: string, error?: unknown) => void;
}
