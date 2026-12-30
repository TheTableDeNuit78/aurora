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
 * The streams' own life — opened again after a cut, a silence or an expired
 * token, stopped by a refusal — is the same on the phone (5.1):
 * `BackupStreams`, in the shared library. `pause()` (offline) closes all and
 * tries nothing; `start()` reopens; `stop()` is final.
 */
import { BACKUP_KIND_MODULES } from '@iptvnator/shared/database';
import {
    backupClearTimer,
    backupSetTimer,
    BackupStreams,
} from '@iptvnator/shared/firebase-backup';
import { applyHeard } from './backup-listen-apply';
import {
    BACKUP_SEND_CATCH_UP_MS,
    BackupCatchUp,
} from './backup-listen-catchup';
import { heardChange, placeDepth, placesOf } from './backup-listen-places';
import type { HeardPlace } from './backup-listen-places';
import { BackupNewest, placeId } from './backup-listen-newest';
import type { BackupListenDeps } from './backup-listen-types';
import { backupBranch } from './backup-sender';

// The dependencies live apart (`backup-listen-types.ts`); importers keep this
// path, and the waits' too.
export type { BackupListenDeps } from './backup-listen-types';
export {
    BACKUP_LISTEN_IDLE_MS,
    BACKUP_LISTEN_RETRY_FIRST_MS,
    BACKUP_LISTEN_RETRY_MAX_MS,
    BACKUP_LISTEN_STABLE_MS,
} from '@iptvnator/shared/firebase-backup';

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
}

export class BackupListen {
    private readonly deps: BackupListenDeps;
    private readonly branches: readonly Branch[];
    private readonly streams: BackupStreams;
    /** The newest heard at each place: its date, an account's, to put back. */
    private readonly newest: BackupNewest;
    /** 3R-FIREBASE-ENVOI-SANS-ECRASER: what was heard, for the sends. */
    readonly catchUp: BackupCatchUp;

    constructor(deps: BackupListenDeps) {
        this.deps = deps;
        const log = (message: string, error?: unknown): void =>
            this.log(message, error);
        this.catchUp = new BackupCatchUp(
            () => this.heldFor() === 0,
            deps.setTimer ?? backupSetTimer,
            deps.clearTimer ?? backupClearTimer
        );
        this.newest = new BackupNewest({
            ...deps,
            live: () => this.streams.live,
            log,
        });
        const branches: Branch[] = [];
        for (const kind of deps.kinds ?? BACKUP_LISTENED_KINDS) {
            const name = backupBranch(kind);
            // Never the « déjà vus », whoever asks.
            if (name === undefined || BACKUP_NOT_LISTENED.indexOf(kind) >= 0)
                continue;
            branches.push({ kind, name, depth: placeDepth(kind) });
        }
        this.branches = branches;
        const { client, session, keepSession, refused, now } = deps;
        const { setTimer, clearTimer, retryFirstMs, retryMaxMs } = deps;
        this.streams = new BackupStreams(
            {
                ...{ client, session, keepSession, refused, now },
                ...{ setTimer, clearTimer, retryFirstMs, retryMaxMs },
                idleMs: deps.idleMs,
                stableMs: deps.stableMs,
                take: (name, event, data, first) =>
                    this.take(name, event, data, first),
                settled: () => this.catchUp.release(),
                log,
            },
            branches.map(({ name }) => name)
        );
    }

    /** Streams open now. */
    get openStreams(): number {
        return this.streams.open;
    }

    /** Every stream opened (again after `pause`); never after `stop()`. */
    start(): void {
        this.streams.start();
    }

    /** Offline: every stream closed, nothing tried until `start()`. */
    pause(): void {
        this.streams.pause();
    }

    /** Final: every stream closed, none opened again. */
    stop(): void {
        this.streams.stop();
    }

    /**
     * 3R-FIREBASE-ECOUTE-SANS-DOUBLE: a branch's tree a read-back just applied
     * here (the start's, an account added's). Nothing applied: the date of
     * each place is kept (never lowered), as for a place this PC sent — the
     * stream's first `put`, the same tree, then takes only what is newer.
     */
    known(branchName: string, tree: unknown): void {
        if (this.streams.stopped) return;
        const branch = this.branchNamed(branchName);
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
        return this.streams.heldFor(
            this.deps.catchUpMs ?? BACKUP_SEND_CATCH_UP_MS
        );
    }

    private branchNamed(name: string): Branch | undefined {
        return this.branches.find((one) => one.name === name);
    }

    /** One `put` or `patch`: its places, but this PC's and older ones. */
    private async take(
        branchName: string,
        event: 'put' | 'patch',
        data: string,
        first: boolean
    ): Promise<void> {
        const branch = this.branchNamed(branchName);
        if (branch === undefined || this.streams.stopped) return;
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
            if (!first) this.deps.unreadable?.();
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
        if (taken.length === 0 || this.streams.stopped) return;
        const outcome = await applyHeard(
            this.deps,
            branch,
            taken,
            this.newest.accounts,
            (message, error) => this.log(message, error)
        );
        if (outcome.error !== null) {
            if (outcome.error === 'unreadable' && !this.streams.stopped)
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

    private log(message: string, error?: unknown): void {
        try {
            this.deps.log?.(`listening: ${message}`, error);
        } catch {
            // The log must never stop the listening.
        }
    }
}
