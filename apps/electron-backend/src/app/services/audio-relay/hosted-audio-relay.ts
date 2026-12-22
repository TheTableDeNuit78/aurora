import type {
    AudioRelayFilmTracks,
    AudioRelayOpenPayload,
    AudioRelayOpenResult,
    HostedAudioRelayAnswer,
    HostedAudioRelayRequest,
    HostedServerParentMessage,
} from '@iptvnator/shared/interfaces';
import type { AudioRelayServer } from './audio-relay.server';

/**
 * The phone's relays have their own owner: a PC page's is its webContents
 * id, always above 0, so the phone can neither read nor close the PC's.
 */
export const HOSTED_AUDIO_RELAY_OWNER = -1;

export interface HostedAudioRelayDeps {
    /** The PC player's relay, on the loopback (the server reads it there). */
    readonly relay: AudioRelayServer;
    /** `openAudioRelay`: the same checks and listing as for the PC's page. */
    readonly open: (
        payload: AudioRelayOpenPayload,
        owner: number,
        relay: AudioRelayServer
    ) => Promise<AudioRelayOpenResult>;
    /** `listAudioRelayTracks`: a film's sound tracks, no relay opened (C416 A). */
    readonly list: (
        payload: AudioRelayOpenPayload,
        relay: AudioRelayServer
    ) => Promise<AudioRelayFilmTracks | null>;
}

function isText(value: unknown): value is string {
    return typeof value === 'string';
}

/** The film a request names, or null without an address. */
function parsePayload(value: unknown): AudioRelayOpenPayload | null {
    if (!value || typeof value !== 'object') return null;
    const fields = value as Partial<Record<string, unknown>>;
    const url = fields['url'];
    if (!isText(url)) return null;
    const header = (key: string): string | null => {
        const text = fields[key];
        return isText(text) ? text : null;
    };
    return {
        url,
        userAgent: header('userAgent'),
        referer: header('referer'),
        origin: header('origin'),
        // C367 C: `true` only — anything else keeps the picture copied.
        ...(fields['convertVideo'] === true ? { convertVideo: true } : {}),
        // 3R-DBZ-NAL-3-OCTETS: `true` only, as above.
        ...(fields['rewrapVideo'] === true ? { rewrapVideo: true } : {}),
    };
}

/** A request the server sent, or null for anything else. */
export function parseHostedAudioRelayRequest(
    value: unknown
): HostedAudioRelayRequest | null {
    if (!value || typeof value !== 'object') return null;
    const request = value as Partial<Record<string, unknown>>;
    const id = request['id'];
    if (typeof id !== 'number' || !Number.isSafeInteger(id)) return null;
    const token = request['token'];
    switch (request['kind']) {
        case 'open':
        case 'tracks': {
            const payload = parsePayload(request['payload']);
            if (!payload) return null;
            return request['kind'] === 'open'
                ? { id, kind: 'open', payload }
                : { id, kind: 'tracks', payload };
        }
        case 'close':
            return isText(token) ? { id, kind: 'close', token } : null;
        case 'subtitles': {
            const after = request['after'];
            return isText(token)
                ? {
                      id,
                      kind: 'subtitles',
                      token,
                      after:
                          typeof after === 'number' && Number.isFinite(after)
                              ? after
                              : 0,
                  }
                : null;
        }
        default:
            return null;
    }
}

/**
 * C329 a (Hugo, 3 Dec 2026 at 19:25: « sur mobile certain serie je n'ai pas
 * le son […] alors que sur pc j'ai le son »; 19:56: « A »). The phone's
 * browser drops an AC-3, E-AC-3 or DTS track like Chromium on the PC, and has
 * no ffmpeg: its page asks the server, which asks here. The relay is the PC
 * player's own — the same checks, the same listing, every sound track and
 * the subtitles — on the loopback, which the server reads and passes on.
 */
export class HostedAudioRelay {
    constructor(private readonly deps: HostedAudioRelayDeps) {}

    async answer(value: unknown): Promise<HostedAudioRelayAnswer | null> {
        const request = parseHostedAudioRelayRequest(value);
        if (!request) return null;
        const { relay } = this.deps;
        switch (request.kind) {
            case 'open': {
                let result: AudioRelayOpenResult;
                try {
                    result = await this.deps.open(
                        request.payload,
                        HOSTED_AUDIO_RELAY_OWNER,
                        relay
                    );
                } catch {
                    // The phone's film plays as it is, as on the PC.
                    result = { ok: false, reason: 'unavailable' };
                }
                return { id: request.id, kind: 'open', result };
            }
            case 'close':
                relay.close(request.token, HOSTED_AUDIO_RELAY_OWNER);
                return { id: request.id, kind: 'close' };
            case 'subtitles':
                return {
                    id: request.id,
                    kind: 'subtitles',
                    update: relay.readSubtitles(
                        request.token,
                        HOSTED_AUDIO_RELAY_OWNER,
                        request.after
                    ),
                };
            case 'tracks': {
                let tracks: AudioRelayFilmTracks | null;
                try {
                    tracks = await this.deps.list(request.payload, relay);
                } catch {
                    // The menu keeps its one line, as before (C416 A).
                    tracks = null;
                }
                return { id: request.id, kind: 'tracks', tracks };
            }
        }
    }

    /** The server stopped: none of the phone's relays outlives it. */
    closeAll(): void {
        this.deps.relay.closeOwner(HOSTED_AUDIO_RELAY_OWNER);
    }

    /**
     * Answers the server's requests while it runs; when it exits, every relay
     * of the phone closes, and one opened too late closes as it arrives.
     */
    attach(worker: HostedAudioRelayWorker): void {
        let alive = true;
        worker.on('message', (message: unknown) => {
            if (
                !message ||
                typeof message !== 'object' ||
                !('audioRelayRequest' in message)
            )
                return;
            void this.answer(message.audioRelayRequest).then((answer) => {
                if (!answer) return;
                if (!alive) {
                    if (answer.kind === 'open' && answer.result.ok)
                        this.deps.relay.close(
                            answer.result.token,
                            HOSTED_AUDIO_RELAY_OWNER
                        );
                    return;
                }
                try {
                    worker.postMessage({ audioRelayAnswer: answer });
                } catch {
                    // The server is going: its exit closes the relays.
                }
            });
        });
        worker.once('exit', () => {
            alive = false;
            this.closeAll();
        });
    }
}

/** The server's process, as `utilityProcess.fork` gives it. */
export interface HostedAudioRelayWorker {
    on(event: 'message', listener: (message: unknown) => void): unknown;
    once(event: 'exit', listener: () => void): unknown;
    postMessage(message: HostedServerParentMessage): void;
}
