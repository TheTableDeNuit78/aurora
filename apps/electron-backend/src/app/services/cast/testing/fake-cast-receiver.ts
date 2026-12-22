import {
    CAST_NAMESPACE,
    CastFrameReader,
    encodeCastMessage,
} from '../cast-protocol';

/**
 * A fake Cast TV for the essays (C228 d): Hugo's real TV never receives
 * anything from an essay (30 Nov 2026 at 18:28: « il faut rien envoye a la
 * tele »). It answers like Google's Default Media Receiver — LAUNCH, LOAD,
 * PLAY, PAUSE, STOP, GET_STATUS — and lets the essay move its clock, end the
 * film, or press « stop » on the TV's remote.
 */

export interface FakeCastLoad {
    readonly contentId: string;
    readonly contentType: string;
    readonly streamType: string;
    readonly title: string;
    readonly subtitle: string | null;
}

type PlayerState = 'IDLE' | 'BUFFERING' | 'PLAYING' | 'PAUSED';

const APP_ID = 'CC1AD845';
const TRANSPORT_ID = 'web-7';

export class FakeCastReceiver {
    readonly loads: FakeCastLoad[] = [];
    readonly received: string[] = [];
    private readonly reader = new CastFrameReader();
    private appRunning = false;
    private mediaSessionId = 0;
    private state: PlayerState = 'IDLE';
    private idleReason: string | null = null;
    private currentTime = 0;
    private sender = 'sender-0';
    /** The next LOAD fails (a stream the TV cannot read). */
    failNextLoad = false;
    /** A TV that hears but no longer answers (busy, or going to sleep). */
    silent = false;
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

    /** The stream ended (the end of the film, or a cut connection). */
    finish(): void {
        this.state = 'IDLE';
        this.idleReason = 'FINISHED';
        this.broadcastMedia(0);
    }

    /** Someone pressed « stop » on the TV's remote. */
    stopFromRemote(): void {
        this.state = 'IDLE';
        this.idleReason = 'CANCELLED';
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
                          ...(this.state === 'IDLE' && this.idleReason
                              ? { idleReason: this.idleReason }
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
            const media = (payload['media'] ?? {}) as Record<string, unknown>;
            const metadata = (media['metadata'] ?? {}) as Record<string, unknown>;
            const load: FakeCastLoad = {
                contentId: String(media['contentId']),
                contentType: String(media['contentType']),
                streamType: String(media['streamType']),
                title: String(metadata['title'] ?? ''),
                subtitle: (metadata['subtitle'] as string | undefined) ?? null,
            };
            this.loads.push(load);
            if (this.failNextLoad) {
                this.failNextLoad = false;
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
            this.currentTime = Number(payload['currentTime'] ?? 0);
            this.state = 'PLAYING';
            this.idleReason = null;
            this.onLoad?.(load);
            this.broadcastMedia(requestId);
            return;
        }
        if (type === 'PAUSE' && this.state !== 'IDLE') this.state = 'PAUSED';
        if (type === 'PLAY' && this.state !== 'IDLE') this.state = 'PLAYING';
        if (type === 'STOP') {
            this.state = 'IDLE';
            this.idleReason = 'CANCELLED';
        }
        this.broadcastMedia(requestId);
    }
}
