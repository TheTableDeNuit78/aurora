import type {
    CastErrorCode,
    CastPlaybackState,
    CastPlaybackStatus,
} from '@iptvnator/shared/interfaces';
import { type CastItem, CastRun } from './cast-run';
import type { CastStream } from './cast-session';
import type { DlnaControl, DlnaMeta } from './dlna-control';
import type { TvSession } from './tv-session';

/**
 * One film, or a run of episodes, playing on a DLNA TV (C273 a) — Hugo's
 * Edenwood « TV Chambre », which has no Cast. The same bar, « Épisodes »
 * list and saved positions as the Freebox (`CastSession`).
 *
 * The TV reads this PC's relay, as the Cast TV does. It is asked what it
 * does every `pollMs` (GetTransportInfo, GetPositionInfo): it tells nothing
 * by itself. It never gives the film's length: the one the app or the relay
 * knows is kept.
 *
 * When the relay knows the film's length and bit rate, the TV reads it as
 * MPEG-TS with a length (`audio-relay-ts.ts`): its clock is the film's own,
 * and it jumps in it by itself — its remote's jumps work, and a jump or a
 * resume is a Seek (Hugo, 15:47: « Le bouton de la télécommande pour skipper
 * […] ne marche pas » ; « il repart de zéro »). A Seek is taken only once
 * the TV plays and its clock moves (16:11, 16:17), so a resume waits for
 * that, and one not taken is given again. Otherwise, the relay's MP4: the
 * clock starts at 0 with each stream, the position is `offset + RelTime`,
 * and a jump is a new stream at that second (a Seek left the picture frozen
 * there, 1 Dec. 2026 at 14:47).
 *
 * A stream that stops far from the end is taken as stopped by Hugo (its
 * remote's stop): the TV does not say why, and starting it again by itself
 * would fight his remote. Near the end (2 min), the next episode follows.
 */

const END_SECONDS = 120;
/** SOAP failures in a row before the TV is taken as gone. */
const MAX_FAILURES = 5;
/** A stream not playing after this is taken as refused by the TV. */
const START_TIMEOUT_MS = 20_000;
/** A Seek not taken after this is given again, at most `SEEK_TRIES` times. */
const SEEK_RETRY_MS = 4000;
const SEEK_TRIES = 3;
/** A clock this close to the target took the Seek (a keyframe away). */
const SEEK_NEAR_SECONDS = 15;

export interface DlnaStream extends CastStream {
    /** The relay's MPEG-TS, when the film's length and bit rate are known. */
    readonly transportStream?: {
        readonly url: string;
        readonly sizeBytes: number;
    } | null;
}

/** A Seek the TV has not taken yet. */
interface PendingSeek {
    readonly target: number;
    sentAt: number | null;
    tries: number;
}

export interface DlnaSessionDeps {
    readonly control: DlnaControl;
    readonly deviceName: string;
    readonly openStream: (item: CastItem, startSeconds: number) => Promise<DlnaStream>;
    readonly closeStream: () => void;
    readonly onStatus: (status: CastPlaybackStatus) => void;
    readonly onPosition: (
        item: CastItem,
        positionSeconds: number,
        durationSeconds: number | null,
        final: boolean
    ) => void;
    readonly pollMs?: number;
    readonly positionEveryMs?: number;
    readonly startTimeoutMs?: number;
    readonly now?: () => number;
}

function within<T>(promise: Promise<T>, ms: number): Promise<T> {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('timeout')), ms);
        promise.then(
            (value) => {
                clearTimeout(timer);
                resolve(value);
            },
            (error) => {
                clearTimeout(timer);
                reject(error);
            }
        );
    });
}

/** `left`: the seconds this stream lasts (the film's length less its start). */
export function dlnaMeta(
    item: CastItem,
    left: number | null = null,
    sizeBytes: number | null = null
): DlnaMeta {
    return {
        title: item.title,
        subtitle: item.subtitle ?? null,
        poster: item.poster ?? null,
        episode: item.contentInfo?.contentType === 'episode',
        durationSeconds: left !== null && left > 0 ? left : null,
        ...(sizeBytes !== null ? { transportStream: { sizeBytes } } : {}),
    };
}

export class DlnaSession implements TvSession {
    private queue: CastItem[] = [];
    private run = new CastRun([]);
    private index = 0;
    private offset = 0;
    private position = 0;
    private duration: number | null = null;
    private state: CastPlaybackState = 'connecting';
    private error: CastErrorCode | undefined;
    private loading = false;
    /** The TV played the current stream at least once. */
    private played = false;
    /**
     * The TV played this film or episode at least once, in any of its
     * streams: a jump opens a new stream, and a stop before the TV plays it
     * again still saves where Hugo jumped to.
     */
    private watched = false;
    private loadedAt = 0;
    private failures = 0;
    private asking = false;
    /** Bumped by each load: an answer about an older stream is dropped. */
    private generation = 0;
    private finalSaved = false;
    private lastPositionSent = 0;
    private poll: ReturnType<typeof setInterval> | null = null;
    /** The current stream is the relay's MPEG-TS: the TV jumps in it. */
    private transportStream = false;
    private pendingSeek: PendingSeek | null = null;

    constructor(private readonly deps: DlnaSessionDeps) {}

    get status(): CastPlaybackStatus {
        const item = this.queue[this.index];
        const playing =
            this.state === 'connecting'
                ? null
                : { position: this.position, duration: this.duration };
        return {
            state: this.state,
            deviceName: this.deps.deviceName,
            title: item?.title ?? '',
            subtitle: item?.subtitle ?? null,
            positionSeconds: this.position,
            durationSeconds: this.duration,
            index: this.index,
            count: this.queue.length,
            streamUrl: item?.source.url ?? null,
            ...(this.queue.length > 1
                ? { queue: this.run.entries(this.index, playing) }
                : {}),
            ...(this.error ? { error: this.error } : {}),
        };
    }

    get current(): CastItem | undefined {
        return this.queue[this.index];
    }

    private get isOver(): boolean {
        return this.state === 'stopped' || this.state === 'error';
    }

    private now(): number {
        return (this.deps.now ?? Date.now)();
    }

    /** Nothing to open on a DLNA TV before the stream: it is ready. */
    prepare(): Promise<void> {
        return Promise.resolve();
    }

    async abandon(): Promise<void> {
        if (this.isOver) return;
        this.end('stopped');
    }

    async start(queue: readonly CastItem[], index = 0): Promise<void> {
        if (queue.length === 0) {
            this.end('error', 'load-failed');
            return;
        }
        this.queue = [...queue];
        this.run = new CastRun(this.queue);
        this.index = Math.min(Math.max(index, 0), this.queue.length - 1);
        this.emit();
        await this.load(this.index, this.queue[this.index].startSeconds ?? 0);
        if (this.isOver) return;
        this.poll = setInterval(() => void this.ask(), this.deps.pollMs ?? 1000);
    }

    pause(): void {
        this.command(() => this.deps.control.pause(), 'paused');
    }

    play(): void {
        this.command(() => this.deps.control.play(), 'playing');
    }

    async seekTo(seconds: number): Promise<void> {
        if (this.isOver || this.state === 'connecting') return;
        const upper = this.duration ? Math.max(this.duration - 5, 0) : Infinity;
        const target = Math.floor(Math.min(Math.max(seconds, 0), upper));
        if (!this.transportStream || this.loading) {
            await this.load(this.index, target);
            return;
        }
        // The same stream: the TV jumps, and its clock stays the film's.
        this.pendingSeek = { target, sentAt: null, tries: 0 };
        this.position = target;
        this.emit();
        if (this.played) this.sendSeek();
    }

    seekBy(deltaSeconds: number): Promise<void> {
        return this.seekTo(this.position + deltaSeconds);
    }

    async next(): Promise<void> {
        if (this.index + 1 >= this.queue.length) return;
        await this.playEpisode(this.index + 1);
    }

    async playEpisode(index: number): Promise<void> {
        if (this.isOver || this.state === 'connecting') return;
        if (!Number.isInteger(index) || index < 0 || index >= this.queue.length) return;
        if (index === this.index) return;
        this.saveFinal();
        await this.load(index, this.run.resumeAt(index));
    }

    /**
     * The position is asked once more first (`waitMs` at most), so the one
     * saved is the exact last second; then the TV is stopped.
     */
    async stop(waitMs = 3000): Promise<void> {
        if (this.isOver) return;
        if (this.played && !this.loading) {
            const generation = this.generation;
            try {
                const at = await within(this.deps.control.position(), waitMs);
                if (
                    at !== null &&
                    generation === this.generation &&
                    !this.pendingSeek
                ) {
                    this.position = this.offset + at;
                }
            } catch {
                // The last position heard stays (one poll old at most).
            }
            if (this.isOver) return;
        }
        this.saveFinal();
        this.deps.control.stop().catch(() => undefined);
        this.end('stopped');
    }

    private command(send: () => Promise<void>, state: CastPlaybackState): void {
        if (this.isOver || this.loading || !this.played) return;
        send()
            .then(() => {
                if (this.isOver || this.loading) return;
                this.state = state;
                this.emit();
            })
            .catch(() => undefined);
    }

    private async load(index: number, startSeconds: number): Promise<void> {
        const item = this.queue[index];
        if (index !== this.index) {
            if (this.state !== 'connecting') {
                this.run.leave(this.index, {
                    position: this.position,
                    duration: this.duration,
                });
            }
            this.duration = null;
            this.watched = false;
        }
        const generation = ++this.generation;
        this.index = index;
        this.offset = Math.max(0, Math.floor(startSeconds));
        this.position = this.offset;
        this.duration = item.durationSeconds ?? this.duration;
        this.finalSaved = false;
        this.played = false;
        this.loading = true;
        this.pendingSeek = null;
        this.state = 'loading';
        this.emit();
        try {
            const stream = await this.deps.openStream(item, this.offset);
            if (generation !== this.generation || this.isOver) return;
            this.duration = stream.durationSeconds ?? this.duration;
            const ts = stream.transportStream ?? null;
            this.transportStream = ts !== null;
            if (ts) {
                // The whole film from its first byte; the resume is a Seek,
                // given once the TV plays (`heard`).
                const start = this.offset;
                this.offset = 0;
                if (start > 0) {
                    this.pendingSeek = { target: start, sentAt: null, tries: 0 };
                }
                await this.deps.control.load(
                    ts.url,
                    dlnaMeta(item, this.duration, ts.sizeBytes)
                );
            } else {
                const left =
                    this.duration !== null ? this.duration - this.offset : null;
                await this.deps.control.load(stream.url, dlnaMeta(item, left));
            }
        } catch {
            if (generation !== this.generation || this.isOver) return;
            this.loading = false;
            this.end('error', 'load-failed');
            return;
        }
        if (generation !== this.generation) return;
        if (this.isOver) {
            // Stopped while the TV was told to play: its Stop may have come
            // before the Play, so it is told once more.
            this.deps.control.stop().catch(() => undefined);
            return;
        }
        this.loading = false;
        this.loadedAt = this.now();
        this.failures = 0;
    }

    private async ask(): Promise<void> {
        if (this.asking || this.loading || this.isOver) return;
        this.asking = true;
        const generation = this.generation;
        try {
            const transport = await this.deps.control.transportState();
            const at = await this.deps.control.position().catch(() => null);
            this.failures = 0;
            if (generation === this.generation && !this.loading && !this.isOver) {
                this.read(transport, at);
            }
        } catch {
            this.failures += 1;
            if (this.failures >= MAX_FAILURES && !this.isOver && !this.loading) {
                // The TV went away (switched off, out of the network).
                this.saveFinal();
                this.end('error', 'lost');
            }
        } finally {
            this.asking = false;
        }
    }

    private read(transport: string, at: number | null): void {
        const live = transport === 'PLAYING' || transport === 'PAUSED_PLAYBACK';
        if (live) {
            this.played = true;
            this.watched = true;
            if (at !== null && at >= 0) this.heard(at, transport === 'PLAYING');
            this.state = transport === 'PLAYING' ? 'playing' : 'paused';
        } else if (transport === 'TRANSITIONING') {
            this.state = this.played ? 'buffering' : 'loading';
        } else if (transport === 'STOPPED' || transport === 'NO_MEDIA_PRESENT') {
            if (this.played) {
                this.onStopped();
                return;
            }
            // Not started yet: the TV opens the stream (STOPPED for a while).
            const waited = this.now() - this.loadedAt;
            if (waited >= (this.deps.startTimeoutMs ?? START_TIMEOUT_MS)) {
                this.end('error', 'load-failed');
            }
            return;
        }
        this.emit();
        this.maybeSendPosition();
    }

    /**
     * The TV's clock. While a Seek is not taken, the bar stays on its target:
     * the TV still says where it was. The first one goes once the clock moves.
     */
    private heard(at: number, playing: boolean): void {
        const pending = this.pendingSeek;
        if (!pending) {
            this.position = this.offset + at;
            return;
        }
        if (
            pending.sentAt !== null &&
            Math.abs(at - pending.target) <= SEEK_NEAR_SECONDS
        ) {
            this.pendingSeek = null;
            this.position = at;
            return;
        }
        this.position = pending.target;
        const due =
            pending.sentAt === null
                ? playing && at >= 1
                : this.now() - pending.sentAt >= SEEK_RETRY_MS;
        if (!due) return;
        if (pending.tries >= SEEK_TRIES) {
            // The TV kept its place: its own clock is believed.
            this.pendingSeek = null;
            this.position = at;
            return;
        }
        this.sendSeek();
    }

    private sendSeek(): void {
        const pending = this.pendingSeek;
        if (!pending) return;
        pending.sentAt = this.now();
        pending.tries += 1;
        // A refusal is like a Seek not taken: given again on a later turn.
        this.deps.control.seek(pending.target).catch(() => undefined);
    }

    private onStopped(): void {
        const nearEnd =
            this.duration !== null && this.position >= this.duration - END_SECONDS;
        if (!nearEnd) {
            // Its remote's stop, or the TV's own end: saved where it is.
            this.saveFinal();
            this.end('stopped');
            return;
        }
        this.position = this.duration as number;
        this.saveFinal();
        if (this.index + 1 < this.queue.length) {
            void this.load(this.index + 1, this.run.resumeAt(this.index + 1));
            return;
        }
        this.end('stopped');
    }

    private maybeSendPosition(): void {
        const item = this.current;
        if (!item || this.state !== 'playing') return;
        const now = this.now();
        if (now - this.lastPositionSent < (this.deps.positionEveryMs ?? 5000)) return;
        this.lastPositionSent = now;
        this.deps.onPosition(item, this.position, this.duration, false);
    }

    private saveFinal(): void {
        const item = this.current;
        if (!item || this.finalSaved || !this.watched) return;
        this.finalSaved = true;
        this.deps.onPosition(item, this.position, this.duration, true);
    }

    private end(state: 'stopped' | 'error', error?: CastErrorCode): void {
        if (this.poll) clearInterval(this.poll);
        this.poll = null;
        this.state = state;
        this.error = error;
        this.loading = false;
        this.deps.closeStream();
        this.emit();
    }

    private emit(): void {
        this.deps.onStatus(this.status);
    }
}
