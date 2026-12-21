import type {
    CastErrorCode,
    CastPlaybackState,
    CastPlaybackStatus,
} from '@iptvnator/shared/interfaces';
import { CAST_RECEIVER_ID, type CastChannel, type CastIncoming } from './cast-channel';
import { buildLoad, CastHls } from './cast-load';
import { CAST_NAMESPACE } from './cast-protocol';
import {
    launchedApp,
    launchReceiver,
    type MediaStatusEntry,
    requestWithin,
} from './cast-receiver';
import { type CastItem, CastRun } from './cast-run';

export type { CastItem } from './cast-run';

/**
 * One film, or a run of episodes, playing on a Cast TV (C228 d).
 *
 * Hugo, 30 Nov 2026 at 18:24: « pour les series faudrait faire en mode
 * jenvoie un episode et ca enchaine et si je quitte le chrome cast ca
 * enregistre ou je suis et quelles serie ou episode j'ai vu , pareil pour
 * film » ; 20:04: « au moment où je quitte la série ou le film, ça doit bien
 * enregistrer la dernière position ».
 *
 * The TV reads the film from this PC's relay (`AudioRelayServer`, the
 * picture copied, the sound in AAC), as VLC did for him. When the relay
 * knows the film's length, it also gives the whole film as an HLS VOD list
 * (C275 b, `cast-load.ts`): the TV then shows the real length, its remote
 * seeks on its own, a jump from Aurora is a SEEK in the list, and the TV's
 * clock is the film's own (the offset is 0). A TV that refuses the list, or
 * does not play it in time, gets the relay's progressive stream instead, for
 * the rest of the session (`CastHls`). That stream has no byte ranges, so
 * the TV is told it is LIVE (no seek bar on its screen), and a jump is a new
 * LOAD of the relay at that second: the TV's clock then starts at 0 again,
 * and the position is `offset + currentTime`.
 */

export type CastState = CastPlaybackState;
export type CastStatus = CastPlaybackStatus;

export interface CastStream {
    /** The relay's address, reachable by the TV, `?start=` included. */
    readonly url: string;
    /**
     * The whole film as an HLS VOD list (from 0), given when its length is
     * known: the TV shows that length and seeks in it (C275 b).
     */
    readonly hlsUrl?: string | null;
    readonly durationSeconds: number | null;
}

export interface CastSessionDeps {
    readonly channel: CastChannel;
    readonly deviceName: string;
    readonly openStream: (item: CastItem, startSeconds: number) => Promise<CastStream>;
    readonly closeStream: () => void;
    readonly onStatus: (status: CastStatus) => void;
    /** `final`: the last, exact position of this film (stop, end, lost TV). */
    readonly onPosition: (
        item: CastItem,
        positionSeconds: number,
        durationSeconds: number | null,
        final: boolean
    ) => void;
    readonly pollMs?: number;
    /** A position saved every 5 s while it plays, as MPV and VLC do. */
    readonly positionEveryMs?: number;
    readonly now?: () => number;
    /** How long the TV has to play an HLS film (15 s when not given). */
    readonly hlsFallbackMs?: number;
}

/** A stream that ends this far before the end was cut: it is resumed. */
const EARLY_END_SECONDS = 120;
const MAX_RESUMES = 3;

export class CastSession {
    private transportId = '';
    private appSessionId = '';
    private mediaSessionId = 0;
    private queue: CastItem[] = [];
    /** The run and where each one was left, for the « Épisodes » list. */
    private run = new CastRun([]);
    private index = 0;
    private offset = 0;
    private position = 0;
    private duration: number | null = null;
    private state: CastState = 'connecting';
    private error: CastErrorCode | undefined;
    private loading = false;
    private resumes = 0;
    private finalSaved = false;
    private lastPositionSent = 0;
    private poll: ReturnType<typeof setInterval> | null = null;
    private launching: Promise<void> | null = null;
    /** Counts LOADs: what comes back for one a newer LOAD replaced is dropped. */
    private loadCount = 0;
    private readonly hls: CastHls;

    constructor(private readonly deps: CastSessionDeps) {
        // A list the TV refused: the stream of today, where the film was.
        this.hls = new CastHls(deps.hlsFallbackMs, () => {
            void this.load(this.index, this.position);
        });
        deps.channel.onMessage((message) => this.onMessage(message));
        deps.channel.onClose(() => {
            // The TV went away (switched off, out of the network).
            if (this.state === 'stopped' || this.state === 'error') return;
            this.saveFinal();
            this.end('error', 'lost');
        });
    }

    get status(): CastStatus {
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
            // The run for the bar's « Épisodes » list (C272 a).
            ...(this.queue.length > 1
                ? { queue: this.run.entries(this.index, playing) }
                : {}),
            ...(this.error ? { error: this.error } : {}),
        };
    }

    get current(): CastItem | undefined {
        return this.queue[this.index];
    }

    /** Opens the receiver on the TV, then plays `queue[index]`. */
    async start(queue: readonly CastItem[], index = 0): Promise<void> {
        if (queue.length === 0) {
            this.end('error', 'load-failed');
            return;
        }
        this.queue = [...queue];
        this.run = new CastRun(this.queue);
        this.index = Math.min(Math.max(index, 0), this.queue.length - 1);
        this.emit();
        try {
            await this.prepare();
        } catch {
            this.end('error', 'launch-failed');
            return;
        }
        await this.load(this.index, this.queue[this.index].startSeconds ?? 0);
        // A film the TV refused, or a stop meanwhile: the session is over,
        // and a poll started now would never be cleared.
        if (this.isOver) return;
        const every = this.deps.pollMs ?? 1000;
        this.poll = setInterval(() => this.askStatus(), every);
    }

    /**
     * Opens the receiver on the TV now, while the PC still looks at the film
     * (Hugo, 1 Dec. 2026 at 13:38: « Faudrait faire en sorte que le film ou
     * la série se démarre vite »): `start` then finds it open.
     */
    prepare(): Promise<void> {
        if (!this.launching) {
            this.launching = launchReceiver(this.deps.channel).then((app) => {
                this.transportId = app.transportId;
                this.appSessionId = app.sessionId;
            });
            // Read by `start` or `abandon`; never an unhandled rejection.
            this.launching.catch(() => undefined);
        }
        return this.launching;
    }

    /**
     * The film cannot go after all (a video the TV cannot read, no relay):
     * the receiver opened for it by `prepare` is closed on the TV.
     */
    async abandon(): Promise<void> {
        if (this.isOver) return;
        if (this.launching) await this.launching.catch(() => undefined);
        this.closeReceiver();
        this.end('stopped');
    }

    private get isOver(): boolean {
        return this.state === 'stopped' || this.state === 'error';
    }

    pause(): void {
        void this.mediaCommand({ type: 'PAUSE' });
    }

    play(): void {
        void this.mediaCommand({ type: 'PLAY' });
    }

    /**
     * A jump. In an HLS list the TV has played, a SEEK (C275 b): the bar goes
     * there at once, nothing loads again. Otherwise the film loads again at
     * that second (the relay starts there, or the list from there).
     */
    async seekTo(seconds: number): Promise<void> {
        if (this.state === 'stopped' || this.state === 'error') return;
        const upper = this.duration ? Math.max(this.duration - 5, 0) : Infinity;
        const at = Math.min(Math.max(seconds, 0), upper);
        if (this.loading || !this.hls.canSeek) return this.load(this.index, at);
        this.position = at;
        this.emit();
        this.hls.seek(at, (message) => this.mediaCommand(message));
    }

    seekBy(deltaSeconds: number): Promise<void> {
        return this.seekTo(this.position + deltaSeconds);
    }

    /** The next episode of the run, when there is one. */
    async next(): Promise<void> {
        if (this.index + 1 >= this.queue.length) return;
        await this.playEpisode(this.index + 1);
    }

    /**
     * That episode of the run, chosen in the bar's « Épisodes » list (C272 a;
     * Hugo, 1 Dec. 2026 at 13:49: « choisir lequel je veux »): the one playing
     * is saved where it is, the chosen one resumes where it was left.
     */
    async playEpisode(index: number): Promise<void> {
        if (this.isOver || this.state === 'connecting') return;
        if (!Number.isInteger(index) || index < 0 || index >= this.queue.length) return;
        if (index === this.index) return;
        this.saveFinal();
        await this.load(index, this.run.resumeAt(index));
    }

    /**
     * Stops the film and closes the receiver on the TV. The position is
     * asked once more first, so the one saved is the exact last second —
     * for `waitMs` at most (Aurora closing cannot wait long): past it, the
     * last position heard (one second old at most) is the one saved.
     */
    async stop(waitMs = 3000): Promise<void> {
        if (this.isOver) return;
        // Nothing may load the film again while the TV says where it is.
        this.hls.halt();
        if (this.mediaSessionId) {
            try {
                const answer = await requestWithin(
                    this.deps.channel,
                    CAST_NAMESPACE.media,
                    this.transportId,
                    { type: 'GET_STATUS', mediaSessionId: this.mediaSessionId },
                    waitMs
                );
                if (!this.isOver) this.readStatus(answer, false);
            } catch {
                // The last position heard stays.
            }
            if (this.isOver) return; // the TV ended it meanwhile, saved
        }
        this.saveFinal();
        if (this.mediaSessionId) {
            this.deps.channel.send(CAST_NAMESPACE.media, this.transportId, {
                type: 'STOP',
                mediaSessionId: this.mediaSessionId,
                requestId: 0,
            });
        }
        this.closeReceiver();
        this.end('stopped');
    }

    private closeReceiver(): void {
        if (!this.appSessionId) return;
        this.deps.channel.send(CAST_NAMESPACE.receiver, CAST_RECEIVER_ID, {
            type: 'STOP',
            sessionId: this.appSessionId,
            requestId: 0,
        });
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
            this.resumes = 0;
            this.duration = null;
        }
        const mine = ++this.loadCount;
        this.index = index;
        const start = Math.max(0, Math.floor(startSeconds));
        this.offset = start;
        this.position = start;
        this.duration = item.durationSeconds ?? this.duration;
        this.finalSaved = false;
        this.loading = true;
        this.state = 'loading';
        this.emit();
        let stream: CastStream;
        try {
            stream = await this.deps.openStream(item, start);
        } catch {
            if (mine !== this.loadCount || this.isOver) return;
            this.loading = false;
            this.end('error', 'load-failed');
            return;
        }
        // Replaced by a newer LOAD, or stopped meanwhile.
        if (mine !== this.loadCount || this.state !== 'loading') return;
        this.duration = stream.durationSeconds ?? this.duration;
        const hlsUrl = this.hls.begin(stream.hlsUrl);
        // The list holds the whole film: the TV's clock is the film's.
        if (hlsUrl) this.offset = 0;
        let answer: CastIncoming | undefined;
        try {
            answer = await this.deps.channel.request(
                CAST_NAMESPACE.media,
                this.transportId,
                buildLoad(item, {
                    url: stream.url,
                    hlsUrl,
                    startSeconds: start,
                    durationSeconds: this.duration,
                })
            );
        } catch {
            // No answer: read below as a refusal.
        }
        if (mine !== this.loadCount || this.isOver) return;
        if (!answer || answer.payload['type'] !== 'MEDIA_STATUS') {
            // An HLS list refused: the stream of today goes instead.
            if (this.hls.refuse()) return;
            this.loading = false;
            this.end('error', 'load-failed');
            return;
        }
        this.loading = false;
        this.readStatus(answer, true);
    }

    private askStatus(): void {
        void this.mediaCommand({ type: 'GET_STATUS' });
    }

    /** A message to the film on the TV; none while a LOAD is on its way. */
    private mediaCommand(message: Record<string, unknown>): Promise<unknown> {
        if (!this.mediaSessionId || this.loading) return Promise.resolve();
        return this.deps.channel
            .request(CAST_NAMESPACE.media, this.transportId, {
                ...message,
                mediaSessionId: this.mediaSessionId,
            })
            .catch(() => undefined);
    }

    private onMessage(message: CastIncoming): void {
        if (
            message.namespace === CAST_NAMESPACE.connection &&
            message.payload['type'] === 'CLOSE' &&
            message.sourceId === this.transportId
        ) {
            // The receiver was closed on the TV (its home button, another app).
            this.saveFinal();
            this.end('stopped');
            return;
        }
        if (
            message.namespace === CAST_NAMESPACE.receiver &&
            message.payload['type'] === 'RECEIVER_STATUS' &&
            this.transportId &&
            !launchedApp(message) &&
            this.state !== 'connecting'
        ) {
            this.saveFinal();
            this.end('stopped');
            return;
        }
        if (
            message.namespace === CAST_NAMESPACE.media &&
            message.payload['type'] === 'MEDIA_STATUS' &&
            !this.loading
        ) {
            this.readStatus(message, false);
        }
    }

    private readStatus(message: CastIncoming, fromLoad: boolean): void {
        const entries = (message.payload['status'] ?? []) as MediaStatusEntry[];
        const entry = entries[0];
        if (!entry) return;
        if (fromLoad && typeof entry.mediaSessionId === 'number') {
            this.mediaSessionId = entry.mediaSessionId;
        }
        if (entry.mediaSessionId !== undefined && entry.mediaSessionId !== this.mediaSessionId) {
            return; // the film that was replaced
        }
        const mediaDuration = entry.media?.duration;
        if (!this.duration && typeof mediaDuration === 'number' && mediaDuration > 0 && Number.isFinite(mediaDuration)) {
            // In an HLS list the offset is 0: the list's length is the film's.
            this.duration = this.offset + mediaDuration;
        }
        // Not while a SEEK is unanswered: the TV may still say where it was.
        const time = this.hls.seeking ? undefined : entry.currentTime;
        if (typeof time === 'number' && time >= 0) {
            this.position = this.offset + time;
        }
        // An HLS list the TV could not play: the stream of today goes.
        if (this.hls.heard(entry)) return;
        switch (entry.playerState) {
            case 'PLAYING':
                this.state = 'playing';
                break;
            case 'PAUSED':
                this.state = 'paused';
                break;
            case 'BUFFERING':
                this.state = 'buffering';
                break;
            case 'IDLE':
                if (!entry.idleReason && entry.extendedStatus?.playerState === 'LOADING') {
                    // Not an end: the TV answers a LOAD « IDLE » while it
                    // opens the stream, then BUFFERING, then PLAYING (seen on
                    // the Freebox Player POP, 1 Dec. 2026).
                    this.state = 'loading';
                    break;
                }
                this.onIdle(entry.idleReason);
                return;
        }
        this.emit();
        this.maybeSendPosition();
    }

    private onIdle(reason: string | undefined): void {
        if (reason === 'INTERRUPTED' || this.loading) return;
        if (reason === 'FINISHED') {
            const cutEarly =
                this.duration !== null &&
                this.position < this.duration - EARLY_END_SECONDS &&
                this.resumes < MAX_RESUMES;
            if (cutEarly) {
                // The provider dropped the stream: carry on where it stopped
                // (in an HLS list, a LOAD of the list from there: the TV's
                // film is over, a SEEK would have nothing to move).
                this.resumes += 1;
                void this.load(this.index, this.position);
                return;
            }
            if (this.duration !== null) this.position = this.duration;
            else this.duration = this.position;
            this.saveFinal();
            if (this.index + 1 < this.queue.length) {
                void this.load(this.index + 1, this.run.resumeAt(this.index + 1));
                return;
            }
            this.end('stopped');
            return;
        }
        this.saveFinal();
        if (reason === 'ERROR') this.end('error', 'playback-failed');
        else this.end('stopped');
    }

    private maybeSendPosition(): void {
        const item = this.current;
        if (!item || this.state !== 'playing') return;
        const now = (this.deps.now ?? Date.now)();
        if (now - this.lastPositionSent < (this.deps.positionEveryMs ?? 5000)) return;
        this.lastPositionSent = now;
        this.deps.onPosition(item, this.position, this.duration, false);
    }

    private saveFinal(): void {
        const item = this.current;
        if (!item || this.finalSaved || this.state === 'connecting') return;
        this.finalSaved = true;
        this.deps.onPosition(item, this.position, this.duration, true);
    }

    private end(state: 'stopped' | 'error', error?: CastErrorCode): void {
        if (this.poll) clearInterval(this.poll);
        this.poll = null;
        this.hls.halt();
        this.state = state;
        this.error = error;
        this.deps.closeStream();
        this.emit();
        this.deps.channel.close();
    }

    private emit(): void {
        this.deps.onStatus(this.status);
    }
}
