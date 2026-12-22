import type {
    ExternalPlayerName,
    ExternalPlayerSession,
    ResolvedPortalPlayback,
} from '@iptvnator/shared/interfaces';
import type { ErrorDetails, ErrorTypes } from 'hls.js';
import type { PlaybackDrmSystem } from './playback-stream-metadata';
import type { MpegTsPlaybackEvidence } from './mpegts-playback-evidence.model';

export * from './mpegts-playback-evidence.model';

export const PlaybackDiagnosticCode = {
    UnsupportedContainer: 'unsupported-container',
    UnsupportedCodec: 'unsupported-codec',
    MediaDecodeError: 'media-decode-error',
    NetworkError: 'network-error',
    BrowserAccessError: 'browser-access-error',
    DrmOrEncryption: 'drm-or-encryption',
    UnknownPlaybackError: 'unknown-playback-error',
} as const;

export type PlaybackDiagnosticCode =
    (typeof PlaybackDiagnosticCode)[keyof typeof PlaybackDiagnosticCode];

export const PlaybackDiagnosticSource = {
    Source: 'source',
    Native: 'native',
    Hls: 'hls',
    MpegTs: 'mpegts',
    Shaka: 'shaka',
} as const;

export type PlaybackDiagnosticSource =
    (typeof PlaybackDiagnosticSource)[keyof typeof PlaybackDiagnosticSource];

export const PlaybackRuntimeSupport = {
    DrmConfigurationUnsupported: 'drm-configuration-unsupported',
    ShakaBrowserUnsupported: 'shaka-browser-unsupported',
} as const;

export type PlaybackRuntimeSupport =
    (typeof PlaybackRuntimeSupport)[keyof typeof PlaybackRuntimeSupport];

/** C318 c (Hugo, 3 Dec 2026 at 14:18): the HTML5 player alone. */
export const InlinePlaybackPlayer = {
    Html5: 'html5',
} as const;

export type InlinePlaybackPlayer =
    (typeof InlinePlaybackPlayer)[keyof typeof InlinePlaybackPlayer];

export interface PlaybackSourceMetadataInput {
    readonly drmSystems?: readonly PlaybackDrmSystem[];
    readonly url: string;
    readonly mimeType?: string;
    readonly player?: InlinePlaybackPlayer;
    readonly audioCodecs?: readonly string[];
    readonly videoCodecs?: readonly string[];
}

export interface PlaybackSourceMetadata {
    readonly drmSystems?: readonly PlaybackDrmSystem[];
    readonly url: string;
    readonly extension: string;
    readonly container: string;
    readonly mimeType?: string;
    readonly player?: InlinePlaybackPlayer;
    readonly audioCodecs: readonly string[];
    readonly videoCodecs: readonly string[];
}

export interface NativePlaybackErrorMetadataInput {
    readonly errorType?: unknown;
}

export interface NativePlaybackErrorInput {
    readonly code?: number;
    readonly message?: string;
    readonly status?: number;
    readonly metadata?: NativePlaybackErrorMetadataInput;
}

/**
 * What the element knew of its source before failing.
 *
 * 3R-DIAG-CONTENEUR-PAR-EXTENSION-F5 (Hugo, 10 Dec 2026 at 02:01: « j'ai
 * voulu passer 10 secondes en avant. Et puis j'ai eu cette erreur-là »):
 * `sourceReadBefore` — this app read the source's metadata itself (not
 * through the audio relay) earlier this session, so its container is one
 * the browser reads.
 */
export interface NativePlaybackContext {
    readonly sourceReadBefore?: boolean;
}

/**
 * 3R-DIAG-SANS-CAUSE-F5 (Hugo, 10 Dec 2026 at 02:07: his copied diagnostic
 * said neither the jump, nor where, nor what the server answered): what the
 * player was doing when it failed — loading the film (its resume point
 * included), jumping in it after it played, or playing.
 */
export const PlaybackPhase = {
    Load: 'load',
    Seek: 'seek',
    Play: 'play',
} as const;

export type PlaybackPhase = (typeof PlaybackPhase)[keyof typeof PlaybackPhase];

/** Where the film was when the player failed (see {@link PlaybackPhase}). */
export interface PlaybackMoment {
    readonly phase: PlaybackPhase;
    /** The film's second: where it was, or where it was asked to start. */
    readonly positionSeconds: number;
    /** The film's length, when known. */
    readonly durationSeconds: number;
    /**
     * Whether that second was already downloaded: outside, the browser had
     * to ask the server for new bytes (a jump beyond what it held).
     */
    readonly positionBuffered: boolean;
}

export const HlsPlaybackDisposition = {
    Fatal: 'fatal',
    Recoverable: 'recoverable',
} as const;

export type HlsPlaybackDisposition =
    (typeof HlsPlaybackDisposition)[keyof typeof HlsPlaybackDisposition];

export const HlsPlaybackStage = {
    Manifest: 'manifest',
    Level: 'level',
    Segment: 'segment',
    Key: 'key',
    Media: 'media',
    Unknown: 'unknown',
} as const;

export type HlsPlaybackStage =
    (typeof HlsPlaybackStage)[keyof typeof HlsPlaybackStage];

export const HlsPlaybackFailure = {
    Http: 'http',
    Timeout: 'timeout',
    Network: 'network',
    Access: 'access',
    Unknown: 'unknown',
} as const;

export type HlsPlaybackFailure =
    (typeof HlsPlaybackFailure)[keyof typeof HlsPlaybackFailure];

export const HlsPlaybackUnknownEngineType = 'unknown' as const;

export type HlsPlaybackEngineType =
    ErrorTypes | typeof HlsPlaybackUnknownEngineType;

export interface HlsPlaybackEvidence {
    readonly engineType: HlsPlaybackEngineType;
    readonly engineDetails: ErrorDetails;
    readonly disposition: HlsPlaybackDisposition;
    readonly stage: HlsPlaybackStage;
    readonly failure: HlsPlaybackFailure;
    readonly httpStatus?: number;
}

export const ShakaPlaybackSeverity = {
    Recoverable: 'recoverable',
    Critical: 'critical',
    Unknown: 'unknown',
} as const;

export type ShakaPlaybackSeverity =
    (typeof ShakaPlaybackSeverity)[keyof typeof ShakaPlaybackSeverity];

export const ShakaPlaybackCategory = {
    Network: 'network',
    Text: 'text',
    Media: 'media',
    Manifest: 'manifest',
    Streaming: 'streaming',
    Drm: 'drm',
    Player: 'player',
    Cast: 'cast',
    Storage: 'storage',
    Ads: 'ads',
    Unknown: 'unknown',
} as const;

export type ShakaPlaybackCategory =
    (typeof ShakaPlaybackCategory)[keyof typeof ShakaPlaybackCategory];

export const ShakaPlaybackDisposition = {
    Terminal: 'terminal',
    Recoverable: 'recoverable',
} as const;

export type ShakaPlaybackDisposition =
    (typeof ShakaPlaybackDisposition)[keyof typeof ShakaPlaybackDisposition];

export const ShakaPlaybackStage = {
    Manifest: 'manifest',
    Segment: 'segment',
    Media: 'media',
    License: 'license',
    Unknown: 'unknown',
} as const;

export type ShakaPlaybackStage =
    (typeof ShakaPlaybackStage)[keyof typeof ShakaPlaybackStage];

export const ShakaPlaybackFailure = {
    Network: 'network',
    Drm: 'drm',
    Manifest: 'manifest',
    Media: 'media',
    Unknown: 'unknown',
} as const;

export type ShakaPlaybackFailure =
    (typeof ShakaPlaybackFailure)[keyof typeof ShakaPlaybackFailure];

export const ShakaPlaybackUnknownCode = 'unknown' as const;

export type ShakaPlaybackEngineCode = number | typeof ShakaPlaybackUnknownCode;

export interface ShakaPlaybackEvidence {
    readonly severity: ShakaPlaybackSeverity;
    readonly category: ShakaPlaybackCategory;
    readonly engineCode: ShakaPlaybackEngineCode;
    readonly disposition: ShakaPlaybackDisposition;
    readonly stage: ShakaPlaybackStage;
    readonly failure: ShakaPlaybackFailure;
    readonly httpStatus?: number;
}

export interface PlaybackDiagnostic {
    /** Declared by the source/configuration, not proof of usable licenses. */
    readonly drmSystems?: readonly PlaybackDrmSystem[];
    readonly code: PlaybackDiagnosticCode;
    readonly source: PlaybackDiagnosticSource;
    readonly sourceUrl: string;
    readonly container: string;
    readonly mimeType?: string;
    readonly player?: InlinePlaybackPlayer;
    readonly audioCodecs: readonly string[];
    readonly videoCodecs: readonly string[];
    readonly runtimeSupport?: PlaybackRuntimeSupport;
    readonly details?: string;
    readonly nativeErrorCode?: number;
    readonly nativeErrorMessage?: string;
    readonly httpStatus?: number;
    readonly nativeErrorType?: string;
    readonly hls?: HlsPlaybackEvidence;
    readonly mpegTs?: MpegTsPlaybackEvidence;
    readonly shaka?: ShakaPlaybackEvidence;
    /** Set only when true: see {@link NativePlaybackContext}. */
    readonly sourceReadBefore?: true;
    /**
     * 3R-SAUT-BLOQUE-SANS-MESSAGE-F4: no error came — the player stayed
     * stuck this long without a byte while it wanted to play.
     */
    readonly stalledSeconds?: number;
    /** Added by the HTML5 player to each failure it reports. */
    readonly moment?: PlaybackMoment;
}

export interface PlaybackFallbackRequest {
    readonly player: ExternalPlayerName;
    readonly playback: ResolvedPortalPlayback;
    readonly diagnostic: PlaybackDiagnostic;
    readonly trackLaunch: (
        launch: Promise<ExternalPlayerSession | void>
    ) => void;
}
