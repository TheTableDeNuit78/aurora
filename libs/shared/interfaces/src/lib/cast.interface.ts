import type { PlayerContentInfo } from './portal-playback.interface';
import type { StreamProbeHeaders } from './vod-source.interface';

/**
 * Sending a film or an episode to a Cast TV (C228 d). Hugo, 30 Nov 2026 at
 * 17:13: « Sur l'application, on ouvre le film pour le mettre direct sur la
 * télé » ; 18:24: « pour les series faudrait faire en mode jenvoie un
 * episode et ca enchaine et si je quitte le chrome cast ca enregistre ou je
 * suis et quelles serie ou episode j'ai vu , pareil pour film » ; 18:28:
 * « n'envoie pas auto des trucs a la tele » — nothing leaves without a click.
 */

/** A TV found on the home network. */
export interface CastDeviceInfo {
    id: string;
    /** The name its owner gave it, e.g. « Freebox Player POP ». */
    name: string;
    model: string;
}

/** One film or episode of what is sent; the main process relays it. */
export interface CastQueueItem extends StreamProbeHeaders {
    /** The provider's stream (http or https). */
    url: string;
    title: string;
    /** « S1 E2 · Le titre » for an episode. */
    subtitle?: string | null;
    poster?: string | null;
    /** The resume point, in seconds. */
    startSeconds?: number;
    durationSeconds?: number | null;
    /** Where its position and « seen » are saved, as for the PC's player. */
    contentInfo?: PlayerContentInfo | null;
    /** Seen to its end before it was sent (the « vu » of the series page). */
    seen?: boolean;
}

export interface CastStartPayload {
    deviceId: string;
    /** A film alone, or the series' episodes in order (C272 a). */
    queue: CastQueueItem[];
    /** The one that plays first; the next ones follow it. 0 when absent. */
    index?: number;
}

/**
 * One episode of the run, as the TV bar's « Épisodes » list shows it (C272 a;
 * Hugo, 1 Dec. 2026 at 13:49: « voir le nombre d'épisode et les saisons et
 * choisir lequel je veux et voir l'avancement de la serie »).
 */
export interface CastQueueEntry {
    /** « S1 · É5 · Le titre » for an episode, the title for a film. */
    label: string;
    /** The season's number; null for a film or an unknown season. */
    season: number | null;
    /** Seen to its end (on the PC or on the TV). */
    seen: boolean;
    /** How far it was watched, 0 to 1; null when never started. */
    progress: number | null;
}

export type CastStartResult =
    | { ok: true }
    | {
          ok: false;
          /**
           * `no-device`: the TV is no longer found; `invalid-url`: a stream
           * the main process does not fetch; `unavailable`: no ffmpeg in this
           * build; `unsupported-video`: a picture the relay cannot carry.
           */
          reason:
              'no-device' | 'invalid-url' | 'unavailable' | 'unsupported-video';
      };

export type CastControl =
    | { type: 'play' }
    | { type: 'pause' }
    | { type: 'seek-by'; seconds: number }
    | { type: 'seek-to'; seconds: number }
    | { type: 'next' }
    /** That episode of the run, chosen in the « Épisodes » list (C272 a). */
    | { type: 'episode'; index: number }
    | { type: 'stop' };

export type CastPlaybackState =
    | 'connecting'
    | 'loading'
    | 'playing'
    | 'paused'
    | 'buffering'
    | 'stopped'
    | 'error';

export type CastErrorCode =
    'launch-failed' | 'load-failed' | 'playback-failed' | 'lost';

/** What the TV is doing, pushed to the page at each change. */
export interface CastPlaybackStatus {
    state: CastPlaybackState;
    deviceName: string;
    title: string;
    subtitle: string | null;
    positionSeconds: number;
    durationSeconds: number | null;
    /** The episode playing in the run, and the run's length. */
    index: number;
    count: number;
    /**
     * The provider's address of what the TV reads now, as the page sent it
     * (never the relay's): the page counts it as one of the account's
     * places and confirms its « Récents » entry, even after a reload.
     */
    streamUrl: string | null;
    /**
     * The whole run, in order (`index` is the one playing), for the bar's
     * « Épisodes » list (C272 a). Absent for a film alone.
     */
    queue?: CastQueueEntry[];
    error?: CastErrorCode;
}

/** The main process pushes the TV's status on this channel. */
export const CAST_STATUS_UPDATE = 'CAST_STATUS_UPDATE';
