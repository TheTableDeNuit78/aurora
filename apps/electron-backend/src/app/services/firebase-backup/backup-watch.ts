/**
 * The watch over the backup queue (`backup_outbox`): nothing written is
 * forgotten, whoever wrote it.
 *
 * Hugo, 30 Nov 2026 19:39: « s'il n'y a pas de connexion, tout se fait, tout
 * se garde sur l'ordinateur, puis après ils sont envoyés à Firebase »; 20:04:
 * « au moment où je quitte la série ou le film, ça doit bien enregistrer la
 * dernière position […] rien oublier ».
 *
 * The queue is filled by SQLite triggers, so a write from the base's worker,
 * from this process, from an import or from a path nobody planned all land
 * there. Every few seconds the watch reads the oldest marks (one small local
 * query, never a request): any mark → `changed()` (the engine keeps its own
 * 30 s cadence and its retries). A position mark that no newer write has
 * replaced for `settleMs` means its player stopped (closed, paused, or moved
 * to the next episode: the episode left keeps its mark) → `flushNow()`, once
 * per mark. The page writes a playing position every 15 s, so 20 s of
 * silence is a stop, for every player (the page, MPV, VLC, the TV, the
 * phone through the server).
 */
import type { BackupMark } from '@iptvnator/shared/database';

/** How often the queue is looked at. */
export const BACKUP_WATCH_INTERVAL_MS = 5_000;
/** A position left alone this long: its player stopped (the page writes every 15 s). */
export const BACKUP_POSITION_SETTLE_MS = 20_000;
/** Marks read per look: the oldest first. */
export const BACKUP_WATCH_LIMIT = 200;

type Awaitable<T> = T | Promise<T>;

export interface BackupWatchDeps {
    /** `readBackupMarks`: the oldest first, `limit` at most. */
    readonly readMarks: (limit: number) => Awaitable<readonly BackupMark[]>;
    /** The engine's `changed()`. */
    readonly changed: () => void;
    /** The engine's `flushNow()`. */
    readonly flushNow: () => Promise<unknown>;
    readonly now?: () => number;
    readonly setTimer?: (run: () => void, ms: number) => unknown;
    readonly clearTimer?: (timer: unknown) => void;
    readonly intervalMs?: number;
    readonly settleMs?: number;
    readonly log?: (message: string, error?: unknown) => void;
}

interface Seen {
    readonly seq: number;
    readonly since: number;
}

const markId = (mark: BackupMark): string => `${mark.kind}|${mark.key}`;

function defaultTimer(run: () => void, ms: number): unknown {
    const timer = setTimeout(run, ms);
    // Never keeps the process alive on its own.
    (timer as { unref?: () => void }).unref?.();
    return timer;
}

export class BackupWatch {
    private readonly deps: BackupWatchDeps;
    private readonly now: () => number;
    private readonly setTimer: (run: () => void, ms: number) => unknown;
    private readonly clearTimer: (timer: unknown) => void;
    private readonly intervalMs: number;
    private readonly settleMs: number;
    /** Each position mark, since when this very `seq` is in the queue. */
    private readonly seen = new Map<string, Seen>();
    /** Position marks already flushed for: never twice for the same `seq`. */
    private readonly flushed = new Map<string, number>();
    private timer: unknown = null;
    private started = false;
    private stopped = false;
    private looking = false;

    constructor(deps: BackupWatchDeps) {
        this.deps = deps;
        this.now = deps.now ?? (() => Date.now());
        this.setTimer = deps.setTimer ?? defaultTimer;
        this.clearTimer =
            deps.clearTimer ??
            ((timer) => clearTimeout(timer as ReturnType<typeof setTimeout>));
        this.intervalMs = deps.intervalMs ?? BACKUP_WATCH_INTERVAL_MS;
        this.settleMs = deps.settleMs ?? BACKUP_POSITION_SETTLE_MS;
    }

    /** Starts looking; twice is once. */
    start(): void {
        if (this.started || this.stopped) return;
        this.started = true;
        this.plan();
    }

    /** One look now (the timer keeps its pace); never throws. */
    async look(): Promise<void> {
        if (this.stopped || this.looking) return;
        this.looking = true;
        try {
            const marks = await this.deps.readMarks(BACKUP_WATCH_LIMIT);
            if (this.stopped) return;
            this.forgetGone(marks);
            if (marks.length === 0) return;
            this.deps.changed();
            if (this.settledPosition(marks)) await this.deps.flushNow();
        } catch (error) {
            this.deps.log?.('the backup watch could not read the queue', error);
        } finally {
            this.looking = false;
        }
    }

    /** Final: no look after this. */
    stop(): void {
        this.stopped = true;
        if (this.timer !== null) this.clearTimer(this.timer);
        this.timer = null;
    }

    private plan(): void {
        if (this.stopped) return;
        this.timer = this.setTimer(() => {
            this.timer = null;
            void this.look().then(() => this.plan());
        }, this.intervalMs);
    }

    /** `true` once per position mark left alone for `settleMs`. */
    private settledPosition(marks: readonly BackupMark[]): boolean {
        const now = this.now();
        let settled = false;
        for (const mark of marks) {
            if (mark.kind !== 'position') continue;
            const id = markId(mark);
            const seen = this.seen.get(id);
            if (seen === undefined || seen.seq !== mark.seq) {
                this.seen.set(id, { seq: mark.seq, since: now });
                continue;
            }
            if (now - seen.since < this.settleMs) continue;
            if (this.flushed.get(id) === mark.seq) continue;
            this.flushed.set(id, mark.seq);
            settled = true;
        }
        return settled;
    }

    /** Marks sent (gone from the queue) are forgotten. */
    private forgetGone(marks: readonly BackupMark[]): void {
        if (marks.length >= BACKUP_WATCH_LIMIT) return;
        const present = new Set(marks.map(markId));
        for (const id of [...this.seen.keys()])
            if (!present.has(id)) this.seen.delete(id);
        for (const id of [...this.flushed.keys()])
            if (!present.has(id)) this.flushed.delete(id);
    }
}
