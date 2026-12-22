import type {
    PlaybackPositionData,
    PlayerContentInfo,
} from '@iptvnator/shared/interfaces';

/**
 * 3R-POSITION-ARRET (Hugo, 30 Nov 2026 at 20:04: « au moment où je quitte la
 * série ou le film, ça doit bien enregistrer la dernière position […] il ne
 * faudrait vraiment pas créer d'erreur et rien oublier »): the resume point of
 * a film or an episode played in MPV or VLC is written on the PC whatever
 * happens — the player closed, Aurora's window closed, the app quitting, or
 * no page listening.
 *
 * The page keeps writing what it receives while its window lives (unchanged).
 * This process writes:
 * - every position the page cannot receive (its window closed or destroyed);
 * - once when a session ends (`closed`, or `error`), its last position;
 * - when Aurora quits (`flush`), the last position of each session, before
 *   the database worker shuts down.
 *
 * 3R-POSITION-MPV-1S (Hugo, 30 Nov 2026 at 19:53: « Pour les films, il
 * faudrait savoir exactement la position »): MPV is read every second, and
 * the page still gets one position every 5 s. The reads in between are only
 * kept (`keep`): never sent, never written while playing. The end of the
 * session and the quit write the newest one, so the resume point is the last
 * second read, not the last one sent to the page.
 *
 * Order: one write at a time per session, each taking the newest position
 * received when it starts, so this process never writes an older second
 * after a newer one. The end-of-session write carries the last position sent
 * to the page, and the page writes in the order it receives: a page write
 * that lands late is followed by the page's own last one, the same second.
 */

/** What MPV or VLC reports (`ExternalPlaybackSnapshot`). */
export interface ExternalPositionSample {
    readonly positionSeconds: number;
    readonly durationSeconds: number | null;
}

export interface ExternalPositionWriter {
    /** One resume point, as the page writes it (`DB_SAVE_PLAYBACK_POSITION`). */
    readonly save: (
        playlistId: string,
        data: PlaybackPositionData
    ) => Promise<void>;
    /** After each confirmed write: the PC's server mirror (`pcPositionSaved`). */
    readonly onSaved?: () => void;
}

export interface ExternalPositionSaverOptions {
    /** Wait before the single retry of a failed write. */
    readonly retryDelayMs?: number;
    /** How long the quit waits for the last writes. */
    readonly flushTimeoutMs?: number;
    /** Where a write that failed twice is told. */
    readonly warn?: (message: string, ...details: unknown[]) => void;
}

export const EXTERNAL_POSITION_RETRY_DELAY_MS = 250;
export const EXTERNAL_POSITION_FLUSH_TIMEOUT_MS = 2_000;
/** Ended sessions remembered, so a poll reply landing after the end is dropped. */
const ENDED_SESSIONS_KEPT = 64;

interface PositionSample {
    /** Arrival order across every session. */
    readonly seq: number;
    /** Whole second and duration: two samples with one key write one row. */
    readonly key: string;
    readonly playlistId: string;
    readonly data: PlaybackPositionData;
}

interface WriteMark {
    readonly seq: number;
    readonly key: string;
}

interface SessionPositions {
    readonly sessionId: string;
    latest: PositionSample | null;
    /** The last position sent to the page, which saves it itself. */
    byPage: WriteMark | null;
    /** The last position this process wrote, confirmed. */
    byMain: WriteMark | null;
    queue: Promise<void>;
    /** A write is waiting in the queue (not started yet). */
    queued: boolean;
    /** The waiting write is a session end or the quit. */
    final: boolean;
}

function newerMark(a: WriteMark | null, b: WriteMark | null): WriteMark | null {
    if (!a) return b;
    if (!b) return a;
    return a.seq >= b.seq ? a : b;
}

function wait(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

export class ExternalPlayerPositionSaver {
    private readonly sessions = new Map<string, SessionPositions>();
    private readonly ended = new Set<string>();
    private writer: ExternalPositionWriter | null = null;
    private seq = 0;
    private readonly retryDelayMs: number;
    private readonly flushTimeoutMs: number;
    private readonly warn: (message: string, ...details: unknown[]) => void;

    constructor(options: ExternalPositionSaverOptions = {}) {
        this.retryDelayMs =
            options.retryDelayMs ?? EXTERNAL_POSITION_RETRY_DELAY_MS;
        this.flushTimeoutMs =
            options.flushTimeoutMs ?? EXTERNAL_POSITION_FLUSH_TIMEOUT_MS;
        this.warn =
            options.warn ??
            ((message, ...details) => console.warn(message, ...details));
    }

    /** The database writer, wired once at startup (none in unit tests). */
    connect(writer: ExternalPositionWriter | null): void {
        this.writer = writer;
    }

    /**
     * Each position MPV or VLC reports. `savedByPage`: it was sent to a live
     * window, whose page saves it; otherwise this process writes it.
     */
    record(
        sessionId: string,
        contentInfo: PlayerContentInfo | null | undefined,
        sample: ExternalPositionSample,
        savedByPage: boolean
    ): void {
        const stored = this.storeLatest(sessionId, contentInfo, sample);
        if (!stored) return;

        if (savedByPage) {
            stored.state.byPage = stored.mark;
            return;
        }
        void this.schedule(stored.state, false);
    }

    /**
     * A position read between two page updates (MPV is read every second):
     * kept as the session's newest, checked like `record`, but neither sent
     * nor written now. The end of the session (`sessionEnded`) or the quit
     * (`flush`) writes it, being newer than what the base holds.
     */
    keep(
        sessionId: string,
        contentInfo: PlayerContentInfo | null | undefined,
        sample: ExternalPositionSample
    ): void {
        this.storeLatest(sessionId, contentInfo, sample);
    }

    /**
     * Makes `sample` the session's newest position. Null when it is refused:
     * no playlist, an ended session, or a second that is not a number.
     */
    private storeLatest(
        sessionId: string,
        contentInfo: PlayerContentInfo | null | undefined,
        sample: ExternalPositionSample
    ): { state: SessionPositions; mark: WriteMark } | null {
        // No playlist (a live channel, an M3U): nothing to save, as before.
        if (!contentInfo?.playlistId || this.ended.has(sessionId)) return null;
        if (
            !Number.isFinite(sample.positionSeconds) ||
            sample.positionSeconds < 0
        ) {
            return null;
        }

        const positionSeconds = Math.floor(sample.positionSeconds);
        const durationSeconds =
            typeof sample.durationSeconds === 'number' &&
            Number.isFinite(sample.durationSeconds) &&
            sample.durationSeconds > 0
                ? sample.durationSeconds
                : null;
        const seq = ++this.seq;
        const key = `${positionSeconds}/${durationSeconds ?? ''}`;
        const state = this.stateOf(sessionId);
        state.latest = {
            seq,
            key,
            playlistId: contentInfo.playlistId,
            // The page's own row (`with-playback-positions.feature.ts`): the
            // same fields, the second rounded down; an unknown duration is
            // left out so the stored one stays.
            data: {
                sessionId,
                ...contentInfo,
                positionSeconds,
                ...(durationSeconds !== null ? { durationSeconds } : {}),
            },
        };
        return { state, mark: { seq, key } };
    }

    /**
     * The player stopped (`closed`) or failed (`error`, which may still be
     * playing): its last position is written once. A closed session is then
     * forgotten, and a poll reply that lands after it is dropped.
     */
    sessionEnded(sessionId: string, closed: boolean): Promise<void> {
        if (closed) this.rememberEnded(sessionId);
        const state = this.sessions.get(sessionId);
        if (!state) return Promise.resolve();

        const run = this.schedule(state, true);
        if (closed) {
            void run.then(() => {
                if (this.sessions.get(sessionId) === state) {
                    this.sessions.delete(sessionId);
                }
            });
        }
        return run;
    }

    /**
     * Aurora is quitting: the last position of each session that this
     * process has not written yet, written now, before the database worker
     * goes (`flushTimeoutMs` at most). Null when nothing waits, so the quit
     * is not held.
     */
    flush(): Promise<void> | null {
        if (!this.writer) return null;

        const runs: Promise<void>[] = [];
        for (const state of this.sessions.values()) {
            if (this.isSettled(state)) continue;
            runs.push(this.schedule(state, true));
        }
        if (runs.length === 0) return null;

        return new Promise<void>((resolve) => {
            const timer = setTimeout(resolve, this.flushTimeoutMs);
            void Promise.all(runs).then(() => {
                clearTimeout(timer);
                resolve();
            });
        });
    }

    private stateOf(sessionId: string): SessionPositions {
        const known = this.sessions.get(sessionId);
        if (known) return known;

        const state: SessionPositions = {
            sessionId,
            latest: null,
            byPage: null,
            byMain: null,
            queue: Promise.resolve(),
            queued: false,
            final: false,
        };
        this.sessions.set(sessionId, state);
        return state;
    }

    private rememberEnded(sessionId: string): void {
        this.ended.delete(sessionId);
        this.ended.add(sessionId);
        if (this.ended.size > ENDED_SESSIONS_KEPT) {
            const oldest = this.ended.values().next();
            if (!oldest.done) this.ended.delete(oldest.value);
        }
    }

    /** At most one write waits per session; it takes the newest position. */
    private schedule(state: SessionPositions, final: boolean): Promise<void> {
        if (final) state.final = true;
        if (state.queued) return state.queue;

        state.queued = true;
        state.queue = state.queue.then(() => this.writeLatest(state));
        return state.queue;
    }

    /** Nothing newer than what this process has written itself. */
    private isSettled(state: SessionPositions): boolean {
        const latest = state.latest;
        if (!latest) return true;
        return !this.needsWrite(state, latest, true);
    }

    private needsWrite(
        state: SessionPositions,
        sample: PositionSample,
        final: boolean
    ): boolean {
        const byMain = state.byMain;
        // Never a position older than (or the same as) this process's last.
        if (byMain && sample.seq <= byMain.seq) return false;

        const inBase = newerMark(state.byPage, byMain);
        if (inBase?.key !== sample.key) return true;
        // The base already holds this second. On the way, no second write.
        // At the end, written unless this process wrote it itself: it cannot
        // tell whether the page's own write went through.
        return final && inBase !== byMain;
    }

    // Never rejects: the queue of the session must keep going.
    private async writeLatest(state: SessionPositions): Promise<void> {
        state.queued = false;
        const final = state.final;
        state.final = false;

        const writer = this.writer;
        const sample = state.latest;
        if (!writer || !sample || !this.needsWrite(state, sample, final)) {
            return;
        }

        try {
            const firstError = await this.save(writer, sample);
            if (firstError === null) {
                this.confirm(state, writer, sample);
                return;
            }

            await wait(this.retryDelayMs);
            // A newer position that arrived meanwhile replaces the failed
            // one: the retry never puts an older second after it.
            const retry = state.latest ?? sample;
            if (!this.needsWrite(state, retry, true)) return;
            const secondError = await this.save(writer, retry);
            if (secondError === null) {
                this.confirm(state, writer, retry);
                return;
            }

            this.warn(
                '[External player] The playback position could not be saved (tried twice)',
                {
                    sessionId: state.sessionId,
                    playlistId: retry.playlistId,
                    contentType: retry.data.contentType,
                    contentXtreamId: retry.data.contentXtreamId,
                    positionSeconds: retry.data.positionSeconds,
                },
                secondError
            );
        } catch (error) {
            // Only a throwing `warn` lands here; nothing else may stop the queue.
            console.error(
                '[External player] Saving the playback position failed',
                error
            );
        }
    }

    /** Null when the write went through, else what it failed with. */
    private async save(
        writer: ExternalPositionWriter,
        sample: PositionSample
    ): Promise<unknown> {
        try {
            await writer.save(sample.playlistId, sample.data);
            return null;
        } catch (error) {
            return error ?? new Error('Unknown playback position save failure');
        }
    }

    private confirm(
        state: SessionPositions,
        writer: ExternalPositionWriter,
        sample: PositionSample
    ): void {
        if (!state.byMain || sample.seq > state.byMain.seq) {
            state.byMain = { seq: sample.seq, key: sample.key };
        }
        try {
            writer.onSaved?.();
        } catch (error) {
            this.warn(
                '[External player] The saved playback position did not reach the server mirror',
                error
            );
        }
    }
}

/** The main process's one saver (MPV and VLC sessions alike). */
export const externalPlayerPositions = new ExternalPlayerPositionSaver();

/** Wired once at startup with the database worker (`deferred-events.ts`). */
export function connectExternalPositionWriter(
    writer: ExternalPositionWriter | null
): void {
    externalPlayerPositions.connect(writer);
}

/** For the quit (`beforeQuitDeferredServices`): null when nothing waits. */
export function flushExternalPlayerPositions(): Promise<void> | null {
    return externalPlayerPositions.flush();
}
