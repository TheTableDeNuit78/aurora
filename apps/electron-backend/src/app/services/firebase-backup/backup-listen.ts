/**
 * 3R-FIREBASE-ECOUTE-DIRECT (Hugo, 6 Dec 2026 at 23:34: « j'ai jamais
 * compris le truc de restaure depuis firebase »; 7 Dec at 22:54: « C et B »):
 * while the backup is on and online, Aurora listens to Firebase — one event
 * stream per branch (`firebase-stream-client.ts`) — and takes what ANOTHER
 * PC changed: accounts, favorites, history, positions, settings,
 * categories, pins, guide links, an M3U list's favorites and channels
 * watched (`account-lists`). Never the « déjà vus » (`heard`, about
 * 10 MB, and their `heard-links`): read at start only, as before.
 *
 * Through the start's own path: the places a `put` or a `patch` brought are
 * handed to `restoreBackup` as their branch's tree, then to `apply`
 * (`applyBackupItems`): a change of this PC not sent yet and newer wins (its
 * mark), its writes make no mark. Never applied: a place this PC sent (its
 * `deviceId`), nor one older than the newest seen at its path (an old send
 * arriving late) — that newest is put back in Firebase instead
 * (3R-FIREBASE-ENVOI-COURSE, `backup-listen-newest.ts`). A stream's first
 * `put` is its whole branch: reopened after
 * a cut, it is the read-back that catches up, with no request more; what the
 * start's read-back just applied (`known`) is not applied a second time.
 *
 * A stream that ends, is cancelled or goes silent (Firebase sends a
 * `keep-alive` about every 30 s) reopens after a wait that grows (1 s,
 * 2 s… at most 1 min). `auth_revoked` or an expired token: the token renewed
 * (one renewal for every stream), then reopened. A refusal only signing in
 * can end: `refused`, nothing reopens. `pause()` (offline) closes all and
 * tries nothing; `start()` reopens; `stop()` is final.
 */
import { BACKUP_KIND_MODULES } from '@iptvnator/shared/database';
import { applyHeard } from './backup-listen-apply';
import {
    BACKUP_SEND_CATCH_UP_MS,
    BackupCatchUp,
} from './backup-listen-catchup';
import { heardChange, placeDepth, placesOf } from './backup-listen-places';
import type { HeardPlace } from './backup-listen-places';
import { BackupNewest, placeId } from './backup-listen-newest';
import type { BackupListenDeps } from './backup-listen-types';
import { backupBranch, needsSignIn } from './backup-sender';
import type { BackupSendErrorCode } from './backup-sender';
import { FirebaseBackupError } from './firebase-rest-client';
import type { FirebaseSession } from './firebase-rest-client';
import type {
    FirebaseStream,
    FirebaseStreamEnd,
} from './firebase-stream-client';

// The dependencies live apart (`backup-listen-types.ts`); importers keep this
// path.
export type { BackupListenDeps } from './backup-listen-types';

export const BACKUP_LISTEN_RETRY_FIRST_MS = 1_000;
export const BACKUP_LISTEN_RETRY_MAX_MS = 60_000;
/** No byte for this long (Firebase's `keep-alive` comes every ~30 s): dead. */
export const BACKUP_LISTEN_IDLE_MS = 90_000;
/** A stream open this long worked: the next wait starts from the first. */
export const BACKUP_LISTEN_STABLE_MS = 60_000;

/** The « déjà vus » and their links: read at start only, never listened to. */
export const BACKUP_NOT_LISTENED: readonly string[] = ['heard', 'heard-link'];

/** One stream each, in this order. */
export const BACKUP_LISTENED_KINDS: readonly string[] = (
    ['account', 'favorite', 'recent', 'position'] as string[]
)
    .concat(BACKUP_KIND_MODULES.map((module) => module.kind))
    .filter((kind) => BACKUP_NOT_LISTENED.indexOf(kind) < 0);

interface Branch {
    readonly kind: string;
    readonly name: string;
    readonly depth: number;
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

function defaultTimer(run: () => void, ms: number): unknown {
    const timer = setTimeout(run, ms);
    // Never keeps the process alive on its own.
    (timer as { unref?: () => void }).unref?.();
    return timer;
}

/** Why a stream closed or could not open (`local`: this PC failed). */
type Ended = FirebaseStreamEnd | 'local';

const codeOf = (error: unknown): Ended =>
    error instanceof FirebaseBackupError ? error.code : 'local';

export class BackupListen {
    private readonly deps: BackupListenDeps;
    private readonly now: () => number;
    private readonly setTimer: (run: () => void, ms: number) => unknown;
    private readonly clearTimer: (timer: unknown) => void;
    private readonly branches: Branch[];
    /** The newest heard at each place: its date, an account's, to put back. */
    private readonly newest: BackupNewest;
    /** 3R-FIREBASE-ENVOI-SANS-ECRASER: what was heard, for the sends. */
    readonly catchUp: BackupCatchUp;
    private renewing: Promise<FirebaseSession> | null = null;
    private running = false;
    private stopped = false;

    constructor(deps: BackupListenDeps) {
        this.deps = deps;
        this.now = deps.now ?? Date.now;
        this.setTimer = deps.setTimer ?? defaultTimer;
        this.clearTimer =
            deps.clearTimer ??
            ((timer) => clearTimeout(timer as ReturnType<typeof setTimeout>));
        this.catchUp = new BackupCatchUp(
            () => this.heldFor() === 0,
            this.setTimer,
            this.clearTimer
        );
        this.newest = new BackupNewest({
            ...deps,
            live: () => this.live(),
            log: (message, error) => this.log(message, error),
        });
        const kinds = deps.kinds ?? BACKUP_LISTENED_KINDS;
        this.branches = [];
        for (const kind of kinds) {
            const name = backupBranch(kind);
            // Never the « déjà vus », whoever asks.
            if (name === undefined || BACKUP_NOT_LISTENED.indexOf(kind) >= 0)
                continue;
            this.branches.push({
                kind,
                name,
                depth: placeDepth(kind),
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
            });
        }
    }

    /** Streams open now. */
    get openStreams(): number {
        return this.branches.filter((branch) => branch.stream !== null).length;
    }

    /** Every stream opened (again after `pause`); never after `stop()`. */
    start(): void {
        if (this.stopped || this.running) return;
        this.running = true;
        for (const branch of this.branches) {
            branch.failures = 0;
            void this.open(branch, null);
        }
    }

    /** Offline: every stream closed, nothing tried until `start()`. */
    pause(): void {
        this.running = false;
        for (const branch of this.branches) this.close(branch);
        // Not listening: no send waits for it any more.
        this.catchUp.release();
    }

    /** Final: every stream closed, none opened again. */
    stop(): void {
        this.stopped = true;
        this.pause();
    }

    /**
     * 3R-FIREBASE-ECOUTE-SANS-DOUBLE: a branch's tree a read-back just applied
     * here (the start's, an account added's). Nothing applied: the date of
     * each place is kept (never lowered), as for a place this PC sent — the
     * stream's first `put`, the same tree, then takes only what is newer.
     */
    known(branchName: string, tree: unknown): void {
        if (this.stopped) return;
        const branch = this.branches.find((one) => one.name === branchName);
        if (branch === undefined) return;
        for (const place of placesOf(tree, branch.depth)) {
            const id = placeId(branch.name, place);
            this.catchUp.hear(id, place.at);
            const seen = this.newest.seen(id);
            // The same date: Firebase's now, kept all the same (to put back).
            if (seen === undefined || seen <= place.at)
                this.newest.keep(branch, place);
        }
    }

    /**
     * 3R-FIREBASE-ENVOI-SANS-ECRASER: a send waits for every stream opening,
     * or open without its first event, `catchUpMs` after it began to open at
     * most: one silent (a proxy holding it) never holds the sends past that.
     */
    caughtUp(): Promise<void> {
        const left = this.heldFor();
        return left === 0 ? Promise.resolve() : this.catchUp.wait(left);
    }

    /** How long the sends are still held; 0: not at all. */
    private heldFor(): number {
        if (!this.live()) return 0;
        const limit = this.deps.catchUpMs ?? BACKUP_SEND_CATCH_UP_MS;
        const now = this.now();
        let left = 0;
        for (const branch of this.branches) {
            if (!branch.opening && (branch.ticket === null || branch.fresh))
                continue;
            left = Math.max(left, branch.since + limit - now);
        }
        return left;
    }

    private live(): boolean {
        return this.running && !this.stopped;
    }

    /** `renew`: the token a stream was refused with, renewed first. */
    private async open(branch: Branch, renew: string | null): Promise<void> {
        this.cancelRetry(branch);
        if (!this.live() || branch.stream !== null || branch.opening) return;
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
        if (!this.live() || branch.stream !== null) return;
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
            if (session !== current && !this.stopped)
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
        if (branch.ticket !== ticket || !this.live()) return;
        this.arm(branch);
        if (event === 'put' || event === 'patch') {
            const named: 'put' | 'patch' = event;
            branch.chain = branch.chain
                .then(() => this.take(branch, named, data))
                .catch((error: unknown) =>
                    this.log(`an event of ${branch.name} failed`, error)
                )
                .then(() => this.tookFirst(branch, ticket));
        } else if (event === 'auth_revoked') {
            this.log(`the token of ${branch.name} expired: renewed`);
            this.close(branch);
            this.failed(branch, 'expired');
        } else if (event === 'cancel') {
            this.log(`Firebase cancelled the stream of ${branch.name}`);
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
        this.catchUp.release();
    }

    /**
     * A stream closed or not opened: refused for good, or opened again —
     * at once after an expired token (the first time), else after a wait
     * that grows; a stream that lived `stableMs` starts the waits over.
     */
    private failed(branch: Branch, end: Ended): void {
        if (!this.live()) return;
        if (end !== null && end !== 'expired' && needsSignIn(end)) {
            this.refuse(end);
            return;
        }
        const lived = this.now() - branch.openedAt;
        if (branch.openedAt > 0 && lived >= this.stableMs())
            branch.failures = 0;
        branch.openedAt = 0;
        const renew = end === 'expired' ? branch.token : null;
        branch.failures += 1;
        if (renew !== null && branch.failures === 1) {
            void this.open(branch, renew);
            return;
        }
        const first = this.deps.retryFirstMs ?? BACKUP_LISTEN_RETRY_FIRST_MS;
        const max = this.deps.retryMaxMs ?? BACKUP_LISTEN_RETRY_MAX_MS;
        const delay = Math.min(first * 2 ** (branch.failures - 1), max);
        this.cancelRetry(branch);
        branch.retry = this.setTimer(() => {
            branch.retry = null;
            void this.open(branch, renew);
        }, delay);
        // Waiting to open again: no send waits for it meanwhile.
        this.catchUp.release();
    }

    private refuse(code: BackupSendErrorCode): void {
        this.log(`Firebase refused the listening (${code})`);
        this.stop();
        try {
            this.deps.refused(code);
        } catch (error) {
            this.log('the refusal could not be handled', error);
        }
    }

    /** One `put` or `patch`: its places, but this PC's and older ones. */
    private async take(
        branch: Branch,
        event: 'put' | 'patch',
        data: string
    ): Promise<void> {
        if (this.stopped) return;
        const change = heardChange(event, data, branch.depth);
        if (change === null) {
            this.log(`an event of ${branch.name} could not be read`);
            return;
        }
        if (change.odd > 0) {
            this.log(`${change.odd} change(s) of ${branch.name} not a place`);
            // 3R-FIREBASE-MDP-CHANGE-ENVOYE-F5: a new password on another PC
            // seals each place's `v` again, nothing else (its date kept):
            // the key is read again (the start's check covers the first).
            if (branch.fresh && !this.stopped) this.deps.unreadable?.();
        }
        const taken: HeardPlace[] = [];
        const older: HeardPlace[] = [];
        for (const place of change.places) {
            const id = placeId(branch.name, place);
            this.catchUp.hear(id, place.at);
            const seen = this.newest.seen(id);
            if (seen !== undefined && place.at < seen) older.push(place);
            // Sent by this PC: its date kept, nothing applied again; the
            // same date again: Firebase's now (sealed again, say), kept.
            else if (place.by === this.deps.deviceId || seen === place.at)
                this.newest.keep(branch, place);
            else taken.push(place);
        }
        // Kept out; Firebase now holds them: the newest goes back over them.
        void this.newest.putBack(branch, older);
        if (taken.length === 0 || this.stopped) return;
        const outcome = await applyHeard(
            this.deps,
            branch,
            taken,
            this.newest.accounts,
            (message, error) => this.log(message, error)
        );
        if (outcome.error !== null) {
            if (outcome.error === 'unreadable' && !this.stopped)
                this.deps.unreadable?.();
            return;
        }
        if (branch.kind === 'account' && outcome.applied > 0)
            this.accountsTaken();
        for (const place of taken) this.newest.keep(branch, place);
    }

    private accountsTaken(): void {
        try {
            this.deps.accountsTaken?.();
        } catch (error) {
            this.log('the accounts taken could not be read', error);
        }
    }

    /** Watched: no byte for `idleMs`, the stream is dead — opened again. */
    private arm(branch: Branch): void {
        this.disarm(branch);
        branch.idle = this.setTimer(() => {
            branch.idle = null;
            if (branch.stream === null || !this.live()) return;
            this.log(`the stream of ${branch.name} went silent`);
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

    private stableMs(): number {
        return this.deps.stableMs ?? BACKUP_LISTEN_STABLE_MS;
    }

    private log(message: string, error?: unknown): void {
        try {
            this.deps.log?.(`listening: ${message}`, error);
        } catch {
            // The log must never stop the listening.
        }
    }
}
