import type { SourceDefinition } from './source-sync.interface';
import type {
    AudioRelayFilmTracks,
    AudioRelayOpenPayload,
    AudioRelayOpenResult,
    AudioRelaySubtitlesUpdate,
} from './vod-source.interface';

export const HOSTED_SERVER_CONTROL = 'hosted-server:control';
export const HOSTED_SERVER_ACCESS_CODE = 'hosted-server:access-code';
/**
 * 3R-TEL-ACTEUR-TMDB-F5: the PC page's TMDB key (null: none, or TMDB off),
 * for its server to lend its phone; kept in memory only.
 */
export const HOSTED_SERVER_TMDB_KEY = 'hosted-server:tmdb-key';
/** T3 (C245 b): accounts the phone added or changed, for the PC to take. */
export const HOSTED_MIRROR_INCOMING = 'hosted-mirror:incoming';
/** The PC page's answer: the account ids it wrote. */
export const HOSTED_MIRROR_APPLIED = 'hosted-mirror:applied';
/**
 * T3 step 3: the PC's database took favourites, views or resume points from
 * the phone — the PC page reloads what shows them.
 */
export const HOSTED_MIRROR_WATCHED_CHANGED = 'hosted-mirror:watched-changed';

export interface HostedMirrorWatchedChanged {
    favorites: boolean;
    history: boolean;
    positions: boolean;
}
/**
 * Marks the PC mirror's own requests to its server, so the server does not
 * call the PC back for a change the PC made itself.
 */
export const HOSTED_MIRROR_HEADER = 'x-aurora-mirror';

export interface HostedMirrorIncoming {
    requestId: string;
    sources: SourceDefinition[];
}

export const HOSTED_SERVER_PORT = 4334;

export type HostedServerCommand =
    | 'status'
    | 'stop'
    | 'forget-previous-address'
    | { start: true; lanAddress?: string };

export interface HostedServerStatus {
    state:
        | 'unavailable'
        | 'stopped'
        | 'starting'
        | 'running'
        | 'stopping'
        | 'error';
    autoStart?: boolean;
    localUrl?: string;
    lanUrl?: string;
    lanAddress?: string;
    availableAddresses?: string[];
    error?: 'port' | 'startup';
    /** The address the phone still knows, the box having changed the PC's. */
    previousLanAddress?: string;
    /** With `lanUrl`: `lanAddress`'s MAC, to reserve it in the box. */
    lanMac?: string;
}

export type HostedServerWorkerMessage =
    | { ready: true; instanceId: string }
    | { error: 'port' | 'startup' }
    /** Something a device wrote on the server (T3: the PC mirror listens). */
    | { changed: string }
    /** C329 a: the phone wants the PC's sound relay for a film. */
    | { audioRelayRequest: HostedAudioRelayRequest };

/**
 * What the PC sends its server: `stop`, the relay's answers, or its TMDB key
 * (3R-TEL-ACTEUR-TMDB-F5; null: none, or TMDB off on the PC).
 */
export type HostedServerParentMessage =
    | 'stop'
    | { audioRelayAnswer: HostedAudioRelayAnswer }
    | { tmdbKey: string | null };

/**
 * C329 a (Hugo, 3 Dec 2026 at 19:56): the phone has no ffmpeg; its page asks
 * the server, the server asks the PC, whose relay gives the sound in AAC —
 * the same relay as the PC's own player. `id` pairs a request with its answer.
 */
export type HostedAudioRelayRequest =
    | { id: number; kind: 'open'; payload: AudioRelayOpenPayload }
    | { id: number; kind: 'close'; token: string }
    | { id: number; kind: 'subtitles'; token: string; after: number }
    /** C416 A: the film's tracks listed, no relay opened. */
    | { id: number; kind: 'tracks'; payload: AudioRelayOpenPayload };

export type HostedAudioRelayAnswer =
    | { id: number; kind: 'open'; result: AudioRelayOpenResult }
    | { id: number; kind: 'close' }
    /** Null: the film could not be read (address refused, no answer). */
    | { id: number; kind: 'tracks'; tracks: AudioRelayFilmTracks | null }
    | {
          id: number;
          kind: 'subtitles';
          update: AudioRelaySubtitlesUpdate | null;
      };

/** The phone's relay routes, under the server's API (`/api`). */
export const HOSTED_AUDIO_RELAY_PATH = '/v1/aurora/audio-relay';
/** Read by the phone's <video>, without a token header: the relay's own. */
export const HOSTED_AUDIO_RELAY_STREAM_PATH = '/v1/aurora/audio-relay/stream';
