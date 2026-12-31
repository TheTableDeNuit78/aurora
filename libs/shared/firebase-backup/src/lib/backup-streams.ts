/**
 * The life of the event streams a device listens to Hugo's backup with, one
 * per branch: one text for the PC (`backup-listen.ts`, electron-backend,
 * 3R-FIREBASE-ECOUTE-DIRECT) and for the app of the phone
 * (`phone/phone-listen.ts`, the mobile app, 5.1). What a change does once
 * heard is each device's own (`take`).
 *
 * A stream that ends, is cancelled or goes silent (Firebase sends a
 * `keep-alive` about every 30 s) reopens after a wait that grows (1 s,
 * 2 s… at most 1 min). `auth_revoked` or an expired token: the token renewed
 * (one renewal for every stream), then reopened. A refusal only signing in
 * can end: `refused`, nothing reopens. `pause()` (offline, or the phone's app
 * behind) closes all and tries nothing; `start()` reopens; `stop()` is final.
 */
import { needsSignIn, type BackupSendErrorCode } from './backup-send';
import {
    FirebaseBackupError,
    type FirebaseSession,
} from './firebase-rest-client';
import type {
    BackupListenClient,
    FirebaseStream,
    FirebaseStreamEnd,
} from './firebase-stream-client';

export const BACKUP_LISTEN_RETRY_FIRST_MS = 1_000;
export const BACKUP_LISTEN_RETRY_MAX_MS = 60_000;
/** No byte for this long (Firebase's `keep-alive` comes every ~30 s): dead. */
export const BACKUP_LISTEN_IDLE_MS = 90_000;
/** A stream open this long worked: the next wait starts from the first. */
export const BACKUP_LISTEN_STABLE_MS = 60_000;

export type BackupSetTimer = (run: () => void, ms: number) => unknown;
export type BackupClearTimer = (timer: unknown) => void;

export const backupSetTimer: BackupSetTimer = (run, ms) => {
    const timer = setTimeout(run, ms);
    // Never keeps the PC's process alive on its own.
    (timer as { unref?: () => void }).unref?.();
    return timer;
};
export const backupClearTimer: BackupClearTimer = (timer) =>
    clearTimeout(timer as ReturnType<typeof setTimeout>);

export interface BackupStreamsDeps {
    readonly client: BackupListenClient;
    /** The session now (the sends renew it too). */
    readonly session: () => FirebaseSession;
    /** A session these streams renewed, to keep. */
    readonly keepSession: (session: FirebaseSession) => void;
    /**
     * One `put` or `patch` of a branch, once the one before it is taken.
     * `first`: its stream's first event, the whole branch.
     */
    readonly take: (
        name: string,
        event: 'put' | 'patch',
        data: string,
        first: boolean
    ) => Promise<void> | void;
    /** `heldFor` may be shorter now: who waits for it looks again. */
    readonly settled?: () => void;
    /** A refusal only signing in again can end: every stream stopped. */
    readonly refused: (code: BackupSendErrorCode) => void;
    readonly now?: () => number;
    readonly setTimer?: BackupSetTimer;
    readonly clearTimer?: BackupClearTimer;
    readonly retryFirstMs?: number;
    readonly retryMaxMs?: number;
    readonly idleMs?: number;
    readonly stableMs?: number;
    /** Never a token, a key or an address. */
    readonly log?: (message: string, error?: unknown) => void;
}

interface Branch {
    readonly name: string;
    stream: FirebaseStream | null;
    /** The stream now's own: a late event of a closed one is never taken. */
    ticket: object | null;
    opening: boolean;
    /** The id token it opened with (`auth_revoked`: that one is renewed). */
    token: string;
    openedAt: number;
    failures: number;
    retry: unknown;
    idle: unknown;
    /** Its events, taken one after the other. */
    chain: Promise<void>;
    /** Its stream's first event taken (the whole branch): caught up. */
    fresh: boolean;
    /** When its stream last began to open (the sends wait from then). */
    since: number;
}

/** Why a stream closed or could not open (`local`: this device failed). */
type Ended = FirebaseStreamEnd | 'local';

const codeOf = (error: unknown): Ended =>
    error instanceof FirebaseBackupError ? error.code : 'local';

export class BackupStreams {
    private readonly now: () => number;
    private readonly setTimer: BackupSetTimer;
    private readonly clearTimer: BackupClearTimer;
    private readonly branches: readonly Branch[];
    private renewing: Promise<FirebaseSession> | null = null;
    private running = false;
    private over = false;

    /** @param names the branches under `users/<uid>`, one stream each. */
    constructor(
        private readonly deps: BackupStreamsDeps,
        names: readonly string[]
    ) {
        this.now = deps.now ?? Date.now;
        this.setTimer = deps.setTimer ?? backupSetTimer;
        this.clearTimer = deps.clearTimer ?? backupClearTimer;
        this.branches = names.map((name) => ({
            name,
            stream: null,
            ticket: null,
            opening: false,
            token: '',
            openedAt: 0,
            failures: 0,
            retry: null,
            idle: null,
            chain: Promise.resolve(),
            fresh: false,
            since: 0,
        }));
    }

    /** Streams open now. */
    get open(): number {
        return this.branches.filter((branch) => branch.stream !== null).length;
    }

    /** Started, neither paused nor stopped since. */
    get live(): boolean {
        return this.running && !this.over;
    }

    get stopped(): boolean {
        return this.over;
    }

    /** Its stream is open, and its whole branch was taken. */
    caughtUp(name: string): boolean {
        return this.branches.some(
            (branch) => branch.name === name && branch.fresh
        );
    }

    /** Every stream opened (again after `pause`); never after `stop()`. */
    start(): void {
        if (this.over || this.running) return;
        this.running = true;
        for (const branch of this.branches) {
            branch.failures = 0;
            void this.reopen(branch, null);
        }
    }

    /** Every stream closed, nothing tried until `start()`. */
    pause(): void {
        this.running = false;
        for (const branch of this.branches) this.close(branch);
        // Not listening: nobody waits for it any more.
        this.deps.settled?.();
    }

    /** Final: every stream closed, none opened again. */
    stop(): void {
        this.over = true;
        this.pause();
    }

    /**
     * How long a stream opening, or open without its first event, is still to
     * be waited for, `limitMs` after it began to open at most; 0: not at all.
     */
    heldFor(limitMs: number): number {
        if (!this.live) return 0;
        const now = this.now();
        let left = 0;
        for (const branch of this.branches) {
            if (!branch.opening && (branch.ticket === null || branch.fresh))
                continue;
            left = Math.max(left, branch.since + limitMs - now);
        }
        return left;
    }

    /** `renew`: the token a stream was refused with, renewed first. */
    private async reopen(branch: Branch, renew: string | null): Promise<void> {
        this.cancelRetry(branch);
        if (!this.live || branch.stream !== null || branch.opening) return;
        branch.opening = true;
        branch.since = this.now();
        let session: FirebaseSession;
        try {
            session = await this.ready(renew);
        } catch (error) {
            branch.opening = false;
            this.failed(branch, codeOf(error));
            return;
        }
        branch.opening = false;
        if (!this.live || branch.stream !== null) return;
        branch.token = session.idToken;
        branch.openedAt = this.now();
        const ticket = {};
        branch.ticket = ticket;
        const stream = this.deps.client.open(
            session,
            ['users', session.uid, branch.name],
            {
                onEvent: (event, data) =>
                    this.heard(branch, ticket, event, data),
                onEnd: (end) => this.ended(branch, ticket, end),
            }
        );
        // Ended at once (never by `FirebaseStreamClient`): already handled.
        if (branch.ticket !== ticket) return;
        branch.stream = stream;
        this.arm(branch);
    }

    /** The session to open with: one renewal at a time for every stream. */
    private ready(renew: string | null): Promise<FirebaseSession> {
        if (this.renewing !== null) return this.renewing;
        const current = this.deps.session();
        const asked =
            renew !== null && current.idToken === renew
                ? this.deps.client.refresh(current)
                : this.deps.client.fresh(current);
        const renewing = asked.then((session) => {
            if (session !== current && !this.over)
                this.deps.keepSession(session);
            return session;
        });
        this.renewing = renewing;
        const done = (): void => {
            if (this.renewing === renewing) this.renewing = null;
        };
        renewing.then(done, done);
        return renewing;
    }

    private heard(
        branch: Branch,
        ticket: object,
        event: string,
        data: string
    ): void {
        if (branch.ticket !== ticket || !this.live) return;
        this.arm(branch);
        if (event === 'put' || event === 'patch') {
            const named: 'put' | 'patch' = event;
            branch.chain = branch.chain
                .then(() =>
                    this.deps.take(branch.name, named, data, !branch.fresh)
                )
                .catch((error: unknown) =>
                    this.deps.log?.(`an event of ${branch.name} failed`, error)
                )
                .then(() => this.tookFirst(branch, ticket));
        } else if (event === 'auth_revoked') {
            this.deps.log?.(`the token of ${branch.name} expired: renewed`);
            this.close(branch);
            this.failed(branch, 'expired');
        } else if (event === 'cancel') {
            this.deps.log?.(`Firebase cancelled the stream of ${branch.name}`);
            this.close(branch);
            this.failed(branch, null);
        }
        // `keep-alive`, and any other: nothing to take.
    }

    private ended(
        branch: Branch,
        ticket: object,
        end: FirebaseStreamEnd
    ): void {
        if (branch.ticket !== ticket) return;
        branch.ticket = null;
        branch.stream = null;
        branch.fresh = false;
        this.disarm(branch);
        this.failed(branch, end);
    }

    /** The stream's first event taken (its whole branch): caught up. */
    private tookFirst(branch: Branch, ticket: object): void {
        if (branch.ticket !== ticket || branch.fresh) return;
        branch.fresh = true;
        this.deps.settled?.();
    }

    /**
     * A stream closed or not opened: refused for good, or opened again —
     * at once after an expired token (the first time), else after a wait
     * that grows; a stream that lived `stableMs` starts the waits over.
     */
    private failed(branch: Branch, end: Ended): void {
        if (!this.live) return;
        if (end !== null && end !== 'expired' && needsSignIn(end)) {
            this.refuse(end);
            return;
        }
        const lived = this.now() - branch.openedAt;
        if (
            branch.openedAt > 0 &&
            lived >= (this.deps.stableMs ?? BACKUP_LISTEN_STABLE_MS)
        )
            branch.failures = 0;
        branch.openedAt = 0;
        const renew = end === 'expired' ? branch.token : null;
        branch.failures += 1;
        if (renew !== null && branch.failures === 1) {
            void this.reopen(branch, renew);
            return;
        }
        const first = this.deps.retryFirstMs ?? BACKUP_LISTEN_RETRY_FIRST_MS;
        const max = this.deps.retryMaxMs ?? BACKUP_LISTEN_RETRY_MAX_MS;
        const delay = Math.min(first * 2 ** (branch.failures - 1), max);
        this.cancelRetry(branch);
        branch.retry = this.setTimer(() => {
            branch.retry = null;
            void this.reopen(branch, renew);
        }, delay);
        // Waiting to open again: nobody waits for it meanwhile.
        this.deps.settled?.();
    }

    private refuse(code: BackupSendErrorCode): void {
        this.deps.log?.(`Firebase refused the listening (${code})`);
        this.stop();
        try {
            this.deps.refused(code);
        } catch (error) {
            this.deps.log?.('the refusal could not be handled', error);
        }
    }

    /** Watched: no byte for `idleMs`, the stream is dead — opened again. */
    private arm(branch: Branch): void {
        this.disarm(branch);
        branch.idle = this.setTimer(() => {
            branch.idle = null;
            if (branch.stream === null || !this.live) return;
            this.deps.log?.(`the stream of ${branch.name} went silent`);
            this.close(branch);
            this.failed(branch, 'timeout');
        }, this.deps.idleMs ?? BACKUP_LISTEN_IDLE_MS);
    }

    private disarm(branch: Branch): void {
        if (branch.idle !== null) this.clearTimer(branch.idle);
        branch.idle = null;
    }

    private cancelRetry(branch: Branch): void {
        if (branch.retry !== null) this.clearTimer(branch.retry);
        branch.retry = null;
    }

    private close(branch: Branch): void {
        const stream = branch.stream;
        branch.stream = null;
        branch.ticket = null;
        branch.fresh = false;
        this.disarm(branch);
        this.cancelRetry(branch);
        stream?.close();
    }
}
