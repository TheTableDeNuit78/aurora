import {
    CAST_NAMESPACE,
    CastFrameReader,
    encodeCastMessage,
} from '../cast-protocol';

/**
 * A fake Cast TV for the essays (C228 d): Hugo's real TV never receives
 * anything from an essay (30 Nov 2026 at 18:28: « il faut rien envoye a la
 * tele »). It answers like Google's Default Media Receiver — LAUNCH, LOAD,
 * PLAY, PAUSE, SEEK, STOP, GET_STATUS — and lets the essay move its clock,
 * end the film, fail it, or press « stop » on the TV's remote. An HLS list
 * (C275 b) can be refused, and its length read as the TV reads it in the
 * list; a plain `video/mp4` LOAD is answered as before.
 */

export interface FakeCastLoad {
    readonly contentId: string;
    readonly contentType: string;
    readonly streamType: string;
    readonly title: string;
    readonly subtitle: string | null;
    /** The address the TV fetches the poster from. */
    readonly poster: string | null;
    /** 0 GENERIC, 1 MOVIE, 2 TV_SHOW… as the LOAD sent it. */
    readonly metadataType: number;
    /** Where the LOAD asked the TV to start, in the media's own seconds. */
    readonly currentTime: number;
    /** The length the LOAD gave (an HLS list's), or null. */
    readonly duration: number | null;
    /** An HLS list's segment formats, or null for a plain stream. */
    readonly hlsSegmentFormat: string | null;
    readonly hlsVideoSegmentFormat: string | null;
}

/** A SEEK as the sender sent it. */
export interface FakeCastSeek {
    readonly mediaSessionId: number;
    readonly currentTime: number;
    readonly resumeState: string | null;
}

type PlayerState = 'IDLE' | 'BUFFERING' | 'PLAYING' | 'PAUSED';

const APP_ID = 'CC1AD845';
const TRANSPORT_ID = 'web-7';

function text(value: unknown): string | null {
    return typeof value === 'string' ? value : null;
}

function readLoad(payload: Record<string, unknown>): FakeCastLoad {
    const media = (payload['media'] ?? {}) as Record<string, unknown>;
    const metadata = (media['metadata'] ?? {}) as Record<string, unknown>;
    const images = (metadata['images'] ?? []) as { url?: unknown }[];
    const duration = media['duration'];
    return {
        contentId: String(media['contentId']),
        contentType: String(media['contentType']),
        streamType: String(media['streamType']),
        title: String(metadata['title'] ?? ''),
        subtitle: (metadata['subtitle'] as string | undefined) ?? null,
        poster: text(images[0]?.url),
        metadataType: Number(metadata['metadataType']),
        currentTime: Number(payload['currentTime'] ?? 0),
        duration: typeof duration === 'number' ? duration : null,
        hlsSegmentFormat: text(media['hlsSegmentFormat']),
        hlsVideoSegmentFormat: text(media['hlsVideoSegmentFormat']),
    };
}

export class FakeCastReceiver {
    readonly loads: FakeCastLoad[] = [];
    /** Every SEEK the TV answered (a silent TV answers none), one object each. */
    readonly seeks: FakeCastSeek[] = [];
    readonly received: string[] = [];
    private readonly reader = new CastFrameReader();
    private appRunning = false;
    private mediaSessionId = 0;
    private state: PlayerState = 'IDLE';
    private idleReason: string | null = null;
    private currentTime = 0;
    private duration: number | null = null;
    private sender = 'sender-0';
    /** The next LOAD fails (a stream the TV cannot read). */
    failNextLoad = false;
    /**
     * A TV whose player cannot read HLS: each HLS LOAD is answered
     * LOAD_FAILED, and `failNextLoad` waits for the plain stream after it.
     */
    refusesHls = false;
    /** A slow TV: each LOAD is acted on and answered this many ms later. */
    answersLoadAfterMs = 0;
    /** The length the TV reads in an HLS list whose LOAD gave none. */
    listDuration: number | null = null;
    /** A TV that hears but no longer answers (busy, or going to sleep). */
    silent = false;
    /**
     * A TV that answers a LOAD « IDLE » with `extendedStatus: LOADING`, and
     * plays only on `startPlaying()` — the Freebox Player POP does so.
     */
    loadsSlowly = false;
    private opening = false;
    /** Called with each LOAD, e.g. to read the first bytes of the stream. */
    onLoad: ((load: FakeCastLoad) => void) | null = null;

    constructor(private readonly write: (data: Buffer) => void) {}

    get playerState(): PlayerState {
        return this.state;
    }

    get time(): number {
        return this.currentTime;
    }

    /** Feed the bytes the sender wrote. */
    receive(chunk: Buffer): void {
        for (const message of this.reader.push(chunk)) {
            const payload = JSON.parse(message.data) as Record<string, unknown>;
            this.sender = message.sourceId;
            this.received.push(`${message.destinationId} ${String(payload['type'])}`);
            if (this.silent) continue;
            this.handle(message.namespace, payload);
        }
    }

    /** The film plays on: `seconds` more, when it is playing. */
    advance(seconds: number): void {
        if (this.state === 'PLAYING') this.currentTime += seconds;
    }

    /** The slow TV (`loadsSlowly`) has opened the stream: it buffers, then plays. */
    startPlaying(): void {
        this.opening = false;
        this.state = 'BUFFERING';
        this.broadcastMedia(0);
        this.state = 'PLAYING';
        this.broadcastMedia(0);
    }

    /** The stream ended (the end of the film, or a cut connection). */
    finish(): void {
        this.state = 'IDLE';
        this.idleReason = 'FINISHED';
        this.broadcastMedia(0);
    }

    /** The TV's player failed: a stream it cannot read, a broken segment. */
    fail(): void {
        this.opening = false;
        this.state = 'IDLE';
        this.idleReason = 'ERROR';
        this.broadcastMedia(0);
    }

    /** Someone pressed « stop » on the TV's remote. */
    stopFromRemote(): void {
        this.state = 'IDLE';
        this.idleReason = 'CANCELLED';
        this.broadcastMedia(0);
    }

    /** The TV tells its status unasked, as receivers do on each change. */
    broadcast(): void {
        this.broadcastMedia(0);
    }

    private reply(namespace: string, payload: Record<string, unknown>): void {
        this.write(
            encodeCastMessage({
                sourceId: namespace === CAST_NAMESPACE.media ? TRANSPORT_ID : 'receiver-0',
                destinationId: this.sender,
                namespace,
                data: JSON.stringify(payload),
            })
        );
    }

    private receiverStatus(requestId: number): void {
        this.reply(CAST_NAMESPACE.receiver, {
            type: 'RECEIVER_STATUS',
            requestId,
            status: {
                applications: this.appRunning
                    ? [
                          {
                              appId: APP_ID,
                              displayName: 'Default Media Receiver',
                              sessionId: 'session-1',
                              transportId: TRANSPORT_ID,
                              namespaces: [{ name: CAST_NAMESPACE.media }],
                          },
                      ]
                    : [],
                volume: { level: 1, muted: false },
            },
        });
    }

    private broadcastMedia(requestId: number): void {
        const status =
            this.mediaSessionId === 0
                ? []
                : [
                      {
                          mediaSessionId: this.mediaSessionId,
                          playerState: this.state,
                          currentTime: this.currentTime,
                          // Only a media with a length says it (a plain
                          // stream sent as LIVE has none).
                          ...(this.duration !== null
                              ? { media: { duration: this.duration } }
                              : {}),
                          ...(this.state === 'IDLE' && this.idleReason
                              ? { idleReason: this.idleReason }
                              : {}),
                          ...(this.opening
                              ? {
                                    extendedStatus: {
                                        playerState: 'LOADING',
                                        mediaSessionId: this.mediaSessionId,
                                    },
                                }
                              : {}),
                      },
                  ];
        this.reply(CAST_NAMESPACE.media, {
            type: 'MEDIA_STATUS',
            requestId,
            status,
        });
    }

    private handle(namespace: string, payload: Record<string, unknown>): void {
        const type = payload['type'];
        const requestId = Number(payload['requestId'] ?? 0);
        if (namespace === CAST_NAMESPACE.heartbeat && type === 'PING') {
            this.reply(CAST_NAMESPACE.heartbeat, { type: 'PONG' });
            return;
        }
        if (namespace === CAST_NAMESPACE.receiver) {
            if (type === 'LAUNCH') {
                if (payload['appId'] !== APP_ID) {
                    this.reply(CAST_NAMESPACE.receiver, {
                        type: 'LAUNCH_ERROR',
                        requestId,
                        reason: 'NOT_FOUND',
                    });
                    return;
                }
                this.appRunning = true;
            } else if (type === 'STOP') {
                this.appRunning = false;
                this.mediaSessionId = 0;
                this.state = 'IDLE';
            }
            this.receiverStatus(requestId);
            return;
        }
        if (namespace !== CAST_NAMESPACE.media) return;
        if (type === 'LOAD') {
            const load = readLoad(payload);
            this.loads.push(load);
            if (this.answersLoadAfterMs > 0) {
                const later = () => this.load(load, requestId);
                setTimeout(later, this.answersLoadAfterMs);
            } else {
                this.load(load, requestId);
            }
            return;
        }
        if (type === 'SEEK') {
            const seek: FakeCastSeek = {
                mediaSessionId: Number(payload['mediaSessionId']),
                currentTime: Number(payload['currentTime']),
                resumeState: text(payload['resumeState']),
            };
            this.seeks.push(seek);
            if (this.state !== 'IDLE') {
                this.currentTime = seek.currentTime;
                if (seek.resumeState === 'PLAYBACK_START') this.state = 'PLAYING';
                if (seek.resumeState === 'PLAYBACK_PAUSE') this.state = 'PAUSED';
            }
        }
        if (type === 'PAUSE' && this.state !== 'IDLE') this.state = 'PAUSED';
        if (type === 'PLAY' && this.state !== 'IDLE') this.state = 'PLAYING';
        if (type === 'STOP') {
            this.state = 'IDLE';
            this.idleReason = 'CANCELLED';
        }
        this.broadcastMedia(requestId);
    }

    private load(load: FakeCastLoad, requestId: number): void {
        const hls = /mpegurl$/i.test(load.contentType);
        const refused = hls && this.refusesHls;
        if (refused || this.failNextLoad) {
            if (!refused) this.failNextLoad = false;
            this.reply(CAST_NAMESPACE.media, { type: 'LOAD_FAILED', requestId });
            return;
        }
        if (this.mediaSessionId !== 0 && this.state !== 'IDLE') {
            // The film being replaced ends, « interrupted ».
            this.state = 'IDLE';
            this.idleReason = 'INTERRUPTED';
            this.broadcastMedia(0);
        }
        this.mediaSessionId += 1;
        this.currentTime = load.currentTime;
        this.duration = load.duration ?? (hls ? this.listDuration : null);
        this.state = this.loadsSlowly ? 'IDLE' : 'PLAYING';
        this.opening = this.loadsSlowly;
        this.idleReason = null;
        this.onLoad?.(load);
        this.broadcastMedia(requestId);
    }
}
