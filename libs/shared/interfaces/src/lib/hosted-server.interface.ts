import type {
    AuroraPcDownload,
    AuroraPcDownloadAsk,
    AuroraPcDownloadResult,
} from './aurora-pc-downloads';
import type { AuroraPcFilm } from './aurora-pc-films';
import type { PcLibraryPlaceSaid } from './aurora-pc-library';
import type { AuroraOthersSeen } from './aurora-others-seen';
import type { AuroraPlayingFilm } from './aurora-playing-film';
import type { AuroraElsewhereStop } from './aurora-playing';
import type { PcLibraryContents } from './pc-library';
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
/**
 * C407 D, the other way: the PC page's own stops (`{ url, at }`, the PC's
 * clock), for its server to tell its phone; kept in memory only.
 */
export const HOSTED_SERVER_PC_STOPS = 'hosted-server:pc-stops';
/**
 * Idea 174: the film the PC's page plays (null: none), for its server to tell
 * its phone; kept in memory only.
 */
export const HOSTED_SERVER_PC_FILM = 'hosted-server:pc-film';
/** Idea 174, the other way: the PC's page takes the film its phone plays. */
export const HOSTED_SERVER_TAKE_PHONE_FILM = 'hosted-server:take-phone-film';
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
    /** The start is about to be asked: the server gets ready, unseen. */
    | 'prepare'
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
 * What the PC sends its server: `stop`, where a prepared one listens (the
 * shared address, or '' for this PC alone), the relay's answers, its TMDB key
 * (3R-TEL-ACTEUR-TMDB-F5; null: none, or TMDB off on the PC), or its own
 * stops (C407 D: the whole list each time, oldest first), with what its
 * players read now (4-IDEE-13-COMPTE-PLEIN-DIT-TON-TELEPHONE-F1, 2/2: absent,
 * they read nothing), who it saw on an account this evening
 * (`aurora-others-seen.ts`: absent, nobody) and the places lost a moment ago
 * (3R-TEL-IGNORE-PLACE-PERDUE-DU-PC-F1: absent, none); or the film it plays
 * (idea 174; null: none).
 */
export type HostedServerParentMessage =
    | 'stop'
    | { listen: string }
    | { audioRelayAnswer: HostedAudioRelayAnswer }
    | { tmdbKey: string | null }
    | {
          pcStops: AuroraElsewhereStop[];
          pcPlaying?: string[];
          pcLost?: AuroraElsewhereStop[];
          pcSeen?: AuroraOthersSeen[];
      }
    | { pcFilm: AuroraPlayingFilm | null };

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
    | { id: number; kind: 'tracks'; payload: AudioRelayOpenPayload }
    /** C510 B: a stream asked by the PC for its phone. */
    | { id: number; kind: 'probe'; probe: HostedStreamProbeAsk }
    /** Idea 137: what is downloaded on the PC, then one of them opened. */
    | { id: number; kind: 'films' }
    | { id: number; kind: 'film'; film: number }
    /** Idea 143: what the PC downloads, then its phone's press on it. */
    | { id: number; kind: 'downloads' }
    | { id: number; kind: 'download'; asked: AuroraPcDownloadAsk }
    /** « Mes fichiers »: what the PC's disks hold, one opened, one left. */
    | { id: number; kind: 'library' }
    | { id: number; kind: 'library-file'; file: string }
    | {
          id: number;
          kind: 'library-place';
          file: string;
          place: PcLibraryPlaceSaid;
      };

export type HostedAudioRelayAnswer =
    | { id: number; kind: 'open'; result: AudioRelayOpenResult }
    | { id: number; kind: 'close' }
    /** Null: the film could not be read (address refused, no answer). */
    | { id: number; kind: 'tracks'; tracks: AudioRelayFilmTracks | null }
    | {
          id: number;
          kind: 'subtitles';
          update: AudioRelaySubtitlesUpdate | null;
      }
    /** Null: the PC could not ask (no probe there, or it failed). */
    | { id: number; kind: 'probe'; response: HostedStreamProbeResponse | null }
    | { id: number; kind: 'films'; films: readonly AuroraPcFilm[] }
    /** Its address on the PC alone. Null: deleted since, or no such film. */
    | { id: number; kind: 'film'; url: string | null }
    /** Null: the PC could not read them; the phone keeps what it had. */
    | {
          id: number;
          kind: 'downloads';
          downloads: readonly AuroraPcDownload[] | null;
      }
    | { id: number; kind: 'download'; result: AuroraPcDownloadResult }
    /** Null: the PC could not read them. Its pictures: on the PC alone. */
    | { id: number; kind: 'library'; contents: PcLibraryContents | null }
    /** Its address on the PC alone. Null: gone since, or no such file. */
    | { id: number; kind: 'library-file'; url: string | null }
    | { id: number; kind: 'library-place'; saved: boolean };

/**
 * C510 B (Hugo, 11 Dec 2026 at 15:51: « 510. On fait ton avis »): the phone's
 * browser cannot ask a provider itself (CORS: 200, 403 and 404 look alike), so
 * its page asks the server, which asks the PC — the PC's own probe, the same
 * checks. Only what the player says needs it: « Ton fournisseur ne répond
 * pas », and the server's answer in the copied diagnostic.
 */
export interface HostedStreamProbeAsk {
    readonly url: string;
    readonly method: 'GET' | 'HEAD';
    readonly userAgent?: string | null;
    readonly referer?: string | null;
    readonly origin?: string | null;
    /** C72 A: a ranged GET's body read for « empty ». */
    readonly detectEmptyBody?: true;
}

/** What the PC's probe heard — never the address (it holds the account). */
export interface HostedStreamProbeResponse {
    /** The HTTP status; 0 when nothing answered. */
    readonly status: number;
    readonly latencyMs?: number;
    readonly emptyBody?: boolean;
    /** With status 0 only: no connection let in at all. */
    readonly unreachable?: true;
}

/** The phone's relay routes, under the server's API (`/api`). */
export const HOSTED_AUDIO_RELAY_PATH = '/v1/aurora/audio-relay';
/** C510 B: the phone's probe, asked of the PC (`/api`). */
export const HOSTED_STREAM_PROBE_PATH = '/v1/aurora/stream-probe';
/** Read by the phone's <video>, without a token header: the relay's own. */
export const HOSTED_AUDIO_RELAY_STREAM_PATH = '/v1/aurora/audio-relay/stream';
