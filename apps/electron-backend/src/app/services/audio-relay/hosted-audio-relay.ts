import {
    parseAuroraPcDownloadAsk,
    parsePcLibraryPlace,
    type AuroraPcDownload,
    type AuroraPcDownloadAsk,
    type AuroraPcDownloadResult,
} from '@iptvnator/shared/interfaces';
import type {
    AuroraPcFilm,
    AudioRelayFilmTracks,
    AudioRelayOpenPayload,
    AudioRelayOpenResult,
    HostedAudioRelayAnswer,
    HostedAudioRelayRequest,
    HostedServerParentMessage,
    HostedStreamProbeAsk,
    HostedStreamProbeResponse,
    PcLibraryContents,
    PcLibraryPlaceSaid,
} from '@iptvnator/shared/interfaces';
import type { AudioRelayServer } from './audio-relay.server';

/**
 * The phone's relays have their own owner: a PC page's is its webContents
 * id, always above 0, so the phone can neither read nor close the PC's.
 */
export const HOSTED_AUDIO_RELAY_OWNER = -1;

/** Ideas 137 and 143: the PC's downloads, for its phone. */
export interface PcFilms {
    list(): Promise<readonly AuroraPcFilm[]>;
    /** The film's address on this PC alone; null when it is gone. */
    open(id: number): Promise<string | null>;
    /** What is on its way, or failed. */
    downloads(): Promise<readonly AuroraPcDownload[]>;
    /** Does it as this PC's own button; never throws. */
    download(asked: AuroraPcDownloadAsk): Promise<AuroraPcDownloadResult>;
}

/** « Mes fichiers »: the films of the PC's disks, for its phone. */
export interface PcFiles {
    contents(): Promise<PcLibraryContents>;
    /** The file's address on this PC alone; null when it is gone. */
    open(id: string): Promise<string | null>;
    savePlace(id: string, place: PcLibraryPlaceSaid): Promise<void>;
}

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
    /**
     * C510 B: `runStreamProbe`, the PC page's own probe (the same checks,
     * the same waits); absent: the phone « could not check ».
     */
    readonly probe?: (ask: HostedStreamProbeAsk) => Promise<{
        readonly status: number;
        readonly latencyMs?: number;
        readonly emptyBody?: boolean;
        readonly unreachable?: true;
    }>;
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

/** The stream a probe names (C510 B), or null without an address or method. */
function parseProbe(value: unknown): HostedStreamProbeAsk | null {
    if (!value || typeof value !== 'object') return null;
    const fields = value as Partial<Record<string, unknown>>;
    const url = fields['url'];
    const method = fields['method'];
    if (!isText(url) || (method !== 'GET' && method !== 'HEAD')) return null;
    const header = (key: string): string | null => {
        const text = fields[key];
        return isText(text) ? text : null;
    };
    return {
        url,
        method,
        userAgent: header('userAgent'),
        referer: header('referer'),
        origin: header('origin'),
        // `true` only: anything else keeps the answer at the headers.
        ...(fields['detectEmptyBody'] === true
            ? { detectEmptyBody: true as const }
            : {}),
    };
}

/** The four facts the phone is given — never the address nor the error. */
function probeFacts(heard: {
    readonly status: number;
    readonly latencyMs?: number;
    readonly emptyBody?: boolean;
    readonly unreachable?: true;
}): HostedStreamProbeResponse {
    return {
        status: heard.status,
        ...(typeof heard.latencyMs === 'number'
            ? { latencyMs: heard.latencyMs }
            : {}),
        ...(typeof heard.emptyBody === 'boolean'
            ? { emptyBody: heard.emptyBody }
            : {}),
        ...(heard.status === 0 && heard.unreachable === true
            ? { unreachable: true as const }
            : {}),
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
        case 'probe': {
            const probe = parseProbe(request['probe']);
            return probe ? { id, kind: 'probe', probe } : null;
        }
        case 'films':
            return { id, kind: 'films' };
        case 'film': {
            const film = request['film'];
            return typeof film === 'number' && Number.isSafeInteger(film)
                ? { id, kind: 'film', film }
                : null;
        }
        case 'downloads':
            return { id, kind: 'downloads' };
        case 'download': {
            const asked = parseAuroraPcDownloadAsk(request['asked']);
            return asked ? { id, kind: 'download', asked } : null;
        }
        case 'library':
            return { id, kind: 'library' };
        case 'library-file': {
            const file = request['file'];
            return isText(file) ? { id, kind: 'library-file', file } : null;
        }
        case 'library-place': {
            const file = request['file'];
            const place = parsePcLibraryPlace(request['place']);
            return isText(file) && place
                ? { id, kind: 'library-place', file, place }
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

    async answer(
        value: unknown,
        pcFilms?: PcFilms,
        pcFiles?: PcFiles
    ): Promise<HostedAudioRelayAnswer | null> {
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
            case 'probe': {
                // C510 B: the phone's player asks what its browser cannot.
                let response: HostedStreamProbeResponse | null = null;
                if (this.deps.probe) {
                    try {
                        response = probeFacts(
                            await this.deps.probe(request.probe)
                        );
                    } catch {
                        // The phone « could not check », as on a failed IPC.
                        response = null;
                    }
                }
                return { id: request.id, kind: 'probe', response };
            }
            case 'films': {
                // Unread: the phone shows no row, its films play as before.
                const films = await pcFilms?.list().catch(() => []);
                return { id: request.id, kind: 'films', films: films ?? [] };
            }
            case 'film': {
                const url = await pcFilms?.open(request.film).catch(() => null);
                return { id: request.id, kind: 'film', url: url ?? null };
            }
            case 'downloads': {
                const downloads = await pcFilms?.downloads().catch(() => null);
                return {
                    id: request.id,
                    kind: 'downloads',
                    downloads: downloads ?? null,
                };
            }
            case 'download': {
                const result = await pcFilms
                    ?.download(request.asked)
                    .catch(() => null);
                return {
                    id: request.id,
                    kind: 'download',
                    result: result ?? { success: false },
                };
            }
            case 'library': {
                const contents = await pcFiles?.contents().catch(() => null);
                return {
                    id: request.id,
                    kind: 'library',
                    contents: contents ?? null,
                };
            }
            case 'library-file': {
                const url = await pcFiles?.open(request.file).catch(() => null);
                return {
                    id: request.id,
                    kind: 'library-file',
                    url: url ?? null,
                };
            }
            case 'library-place': {
                const saved = await pcFiles
                    ?.savePlace(request.file, request.place)
                    .then(() => true)
                    .catch(() => false);
                return {
                    id: request.id,
                    kind: 'library-place',
                    saved: saved ?? false,
                };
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
    attach(
        worker: HostedAudioRelayWorker,
        pcFilms?: PcFilms,
        pcFiles?: PcFiles
    ): void {
        let alive = true;
        worker.on('message', (message: unknown) => {
            if (
                !message ||
                typeof message !== 'object' ||
                !('audioRelayRequest' in message)
            )
                return;
            const answering = this.answer(
                message.audioRelayRequest,
                pcFilms,
                pcFiles
            );
            void answering.then((answer) => {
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
