import { PlayerContentInfo } from './portal-playback.interface';

export type ExternalPlayerName = 'mpv' | 'vlc';

export type ExternalPlayerSessionStatus =
    'launching' | 'opened' | 'playing' | 'error' | 'closed';

/** Why an external player failed, as a session carries it (MPV and VLC left the app). */
export type ExternalPlayerErrorCode =
    | 'start-failed'
    | 'previous-closing'
    | 'closed-unexpectedly'
    | 'stream-open-failed'
    | 'unsupported-protocol'
    | 'connection-failed'
    | 'access-denied'
    | 'stream-not-found'
    | 'timed-out';

export interface ExternalPlayerSession {
    id: string;
    /** Correlates native lifecycle events with the requesting renderer launch. */
    launchId?: string;
    player: ExternalPlayerName;
    status: ExternalPlayerSessionStatus;
    title: string;
    thumbnail?: string | null;
    streamUrl: string;
    contentInfo?: PlayerContentInfo;
    startedAt: string;
    updatedAt: string;
    /**
     * Order in which sessions began in this app run. Unlike `startedAt` it
     * tells apart launches made in the same millisecond.
     */
    launchOrder?: number;
    /** Raw failure detail; the dock translates `errorCode` instead. */
    error?: string;
    errorCode?: ExternalPlayerErrorCode;
    canClose: boolean;
    /** The native player retained this session for an in-place media switch. */
    reuseAvailable?: boolean;
    /** The app explicitly closed or cancelled this session. */
    closedByRequest?: true;
    /** Whether the running player has stopped this stream, when observable. */
    playbackIdle?: boolean;
    /** The current media could not be verified; playbackIdle remains the last known state. */
    playbackUnverified?: boolean;
    /** Whether this launch has confirmed media loading, when supported. */
    mediaLoaded?: boolean;
    /** This runtime has no media observation bridge for the player. */
    mediaObservationUnavailable?: boolean;
    /** The readiness window expired without confirming this launch. */
    mediaReadinessTimedOut?: boolean;
    /** Exact failed replacement displaced by this restored live session. */
    restoredFromSessionId?: string;
}
