import type {
    CastErrorCode,
    CastPlaybackState,
    CastPlaybackStatus,
    PlayerContentInfo,
} from '@iptvnator/shared/interfaces';
import type { AudioRelaySource } from '../audio-relay/audio-relay-args';
import {
    CAST_RECEIVER_ID,
    type CastChannel,
    type CastIncoming,
} from './cast-channel';
import { CAST_DEFAULT_RECEIVER_APP_ID, CAST_NAMESPACE } from './cast-protocol';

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
 * picture copied, the sound in AAC), as VLC did for him. The relay's stream
 * has no byte ranges, so the TV is told it is LIVE (no seek bar on its
 * screen), and a jump is a new LOAD of the relay at that second: the TV's
 * clock then starts at 0 again, and the position is `offset + currentTime`.
 */

export interface CastItem {
    readonly source: AudioRelaySource;
    readonly title: string;
    readonly subtitle?: string | null;
    readonly poster?: string | null;
    readonly startSeconds?: number;
    readonly durationSeconds?: number | null;
    readonly contentInfo?: PlayerContentInfo | null;
}

export type CastState = CastPlaybackState;
export type CastStatus = CastPlaybackStatus;

export interface CastStream {
    /** The relay's address, reachable by the TV, `?start=` included. */
    readonly url: string;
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
}

/** A stream that ends this far before the end was cut: it is resumed. */
const EARLY_END_SECONDS = 120;
const MAX_RESUMES = 3;
const LAUNCH_TIMEOUT_MS = 20000;

interface MediaStatusEntry {
    mediaSessionId?: number;
    playerState?: string;
    idleReason?: string;
    currentTime?: number;
    media?: { duration?: number };
}

export class CastSession {
    private transportId = '';
    private appSessionId = '';
    private mediaSessionId = 0;
    private queue: CastItem[] = [];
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

    constructor(private readonly deps: CastSessionDeps) {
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
        this.index = Math.min(Math.max(index, 0), this.queue.length - 1);
        this.emit();
        try {
            await this.launch();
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

    private get isOver(): boolean {
        return this.state === 'stopped' || this.state === 'error';
    }

    pause(): void {
        this.mediaCommand('PAUSE');
    }

    play(): void {
        this.mediaCommand('PLAY');
    }

    /** A jump: the relay starts again at that second. */
    async seekTo(seconds: number): Promise<void> {
        if (this.state === 'stopped' || this.state === 'error') return;
        const upper = this.duration ? Math.max(this.duration - 5, 0) : Infinity;
        await this.load(this.index, Math.min(Math.max(seconds, 0), upper));
    }

    seekBy(deltaSeconds: number): Promise<void> {
        return this.seekTo(this.position + deltaSeconds);
    }

    /** The next episode of the run, when there is one. */
    async next(): Promise<void> {
        if (this.index + 1 >= this.queue.length) return;
        this.saveFinal();
        await this.load(this.index + 1, this.queue[this.index + 1].startSeconds ?? 0);
    }

    /**
     * Stops the film and closes the receiver on the TV. The position is
     * asked once more first, so the one saved is the exact last second —
     * for `waitMs` at most (Aurora closing cannot wait long): past it, the
     * last position heard (one second old at most) is the one saved.
     */
    async stop(waitMs = 3000): Promise<void> {
        if (this.isOver) return;
        if (this.mediaSessionId) {
            let timer: ReturnType<typeof setTimeout> | undefined;
            try {
                const answer = await Promise.race([
                    this.deps.channel.request(
                        CAST_NAMESPACE.media,
                        this.transportId,
                        { type: 'GET_STATUS', mediaSessionId: this.mediaSessionId }
                    ),
                    new Promise<never>((_, reject) => {
                        timer = setTimeout(
                            () => reject(new Error('no answer in time')),
                            waitMs
                        );
                    }),
                ]);
                if (!this.isOver) this.readStatus(answer, false);
            } catch {
                // The last position heard stays.
            } finally {
                if (timer) clearTimeout(timer);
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
        if (this.appSessionId) {
            this.deps.channel.send(CAST_NAMESPACE.receiver, CAST_RECEIVER_ID, {
                type: 'STOP',
                sessionId: this.appSessionId,
                requestId: 0,
            });
        }
        this.end('stopped');
    }

    private async launch(): Promise<void> {
        const app = await new Promise<Record<string, unknown>>((resolve, reject) => {
            // The receiver takes a few seconds to open; never wait forever.
            const timer = setTimeout(() => {
                stopListening();
                reject(new Error('LAUNCH timed out'));
            }, LAUNCH_TIMEOUT_MS);
            const stopListening = this.deps.channel.onMessage((message) => {
                const found = this.launchedApp(message);
                if (found) {
                    clearTimeout(timer);
                    stopListening();
                    resolve(found);
                }
            });
            this.deps.channel
                .request(CAST_NAMESPACE.receiver, CAST_RECEIVER_ID, {
                    type: 'LAUNCH',
                    appId: CAST_DEFAULT_RECEIVER_APP_ID,
                })
                .then((answer) => {
                    if (answer.payload['type'] === 'LAUNCH_ERROR') {
                        clearTimeout(timer);
                        stopListening();
                        reject(new Error('LAUNCH_ERROR'));
                    }
                }, (error: Error) => {
                    clearTimeout(timer);
                    stopListening();
                    reject(error);
                });
        });
        this.transportId = String(app['transportId']);
        this.appSessionId = String(app['sessionId'] ?? '');
        this.deps.channel.send(CAST_NAMESPACE.connection, this.transportId, {
            type: 'CONNECT',
        });
    }

    private launchedApp(message: CastIncoming): Record<string, unknown> | null {
        if (message.payload['type'] !== 'RECEIVER_STATUS') return null;
        const status = (message.payload['status'] ?? {}) as {
            applications?: Array<Record<string, unknown>>;
        };
        return (
            status.applications?.find(
                (app) =>
                    app['appId'] === CAST_DEFAULT_RECEIVER_APP_ID &&
                    typeof app['transportId'] === 'string'
            ) ?? null
        );
    }

    private async load(index: number, startSeconds: number): Promise<void> {
        const item = this.queue[index];
        if (index !== this.index) {
            this.resumes = 0;
            this.duration = null;
        }
        this.index = index;
        this.offset = Math.max(0, Math.floor(startSeconds));
        this.position = this.offset;
        this.duration = item.durationSeconds ?? this.duration;
        this.finalSaved = false;
        this.loading = true;
        this.state = 'loading';
        this.emit();
        let stream: CastStream;
        try {
            stream = await this.deps.openStream(item, this.offset);
        } catch {
            this.loading = false;
            this.end('error', 'load-failed');
            return;
        }
        if (this.state !== 'loading') return; // stopped meanwhile
        this.duration = stream.durationSeconds ?? this.duration;
        let answer: CastIncoming;
        try {
            answer = await this.deps.channel.request(
                CAST_NAMESPACE.media,
                this.transportId,
                {
                    type: 'LOAD',
                    autoplay: true,
                    currentTime: 0,
                    media: {
                        contentId: stream.url,
                        contentType: 'video/mp4',
                        streamType: 'LIVE',
                        metadata: {
                            metadataType: item.contentInfo?.contentType === 'episode' ? 2 : 1,
                            title: item.title,
                            ...(item.subtitle ? { subtitle: item.subtitle } : {}),
                            ...(item.poster ? { images: [{ url: item.poster }] } : {}),
                        },
                    },
                }
            );
        } catch {
            this.loading = false;
            this.end('error', 'load-failed');
            return;
        }
        this.loading = false;
        if (answer.payload['type'] !== 'MEDIA_STATUS') {
            this.end('error', 'load-failed');
            return;
        }
        this.readStatus(answer, true);
    }

    private askStatus(): void {
        if (!this.mediaSessionId || this.loading) return;
        this.deps.channel
            .request(CAST_NAMESPACE.media, this.transportId, {
                type: 'GET_STATUS',
                mediaSessionId: this.mediaSessionId,
            })
            .catch(() => undefined);
    }

    private mediaCommand(type: 'PAUSE' | 'PLAY'): void {
        if (!this.mediaSessionId || this.loading) return;
        this.deps.channel
            .request(CAST_NAMESPACE.media, this.transportId, {
                type,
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
            !this.launchedApp(message) &&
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
            this.duration = this.offset + mediaDuration;
        }
        if (typeof entry.currentTime === 'number' && entry.currentTime >= 0) {
            this.position = this.offset + entry.currentTime;
        }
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
                // The provider dropped the stream: carry on where it stopped.
                this.resumes += 1;
                void this.load(this.index, this.position);
                return;
            }
            if (this.duration !== null) this.position = this.duration;
            else this.duration = this.position;
            this.saveFinal();
            if (this.index + 1 < this.queue.length) {
                void this.load(this.index + 1, this.queue[this.index + 1].startSeconds ?? 0);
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
