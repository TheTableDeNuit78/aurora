import type {
    HlsPlaybackEvidence,
    MpegTsPlaybackEvidence,
    NativePlaybackContext,
    NativePlaybackErrorInput,
    PlaybackDiagnostic,
    PlaybackDiagnosticCode,
    PlaybackDiagnosticSource,
    PlaybackRuntimeSupport,
    PlaybackSourceMetadata,
    ShakaPlaybackEvidence,
} from './playback-diagnostics.model';
import { PlaybackDiagnosticCode as DiagnosticCode } from './playback-diagnostics.model';
import { HlsPlaybackDisposition } from './playback-diagnostics.model';
import {
    MpegTsPlaybackEngineDetails,
    MpegTsPlaybackFailure,
} from './mpegts-playback-evidence.model';
import { PlaybackDiagnosticSource as DiagnosticSource } from './playback-diagnostics.model';
import { getHlsPlaybackDiagnosticCode } from './hls-playback-evidence.util';
import { isBrowserAccessFailure } from './playback-error-patterns.util';
import { isLikelyContainerIssue } from './playback-media-source.util';

export * from './playback-diagnostics.model';
export { createHlsPlaybackEvidence } from './hls-playback-evidence.util';
export { createMpegTsPlaybackEvidence } from './mpegts-playback-evidence.util';
export {
    createPlaybackSourceMetadata,
    getLikelyBrowserUnsupportedCodecLabels,
    getPlaybackMediaExtensionFromUrl,
} from './playback-media-source.util';

const SOURCE_NOT_SUPPORTED_CODE = 4;
const DECODE_ERROR_CODE = 3;
const NETWORK_ERROR_CODE = 2;
const NATIVE_ERROR_TYPE_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/;

export function classifyNativePlaybackIssue(
    error: NativePlaybackErrorInput | null | undefined,
    metadata: PlaybackSourceMetadata,
    context: NativePlaybackContext = {}
): PlaybackDiagnostic {
    const nativeErrorCode = error?.code;
    const nativeErrorMessage = error?.message || undefined;
    const httpStatus = getNativeHttpStatus(error?.status);
    const nativeErrorType = getNativeErrorType(error?.metadata?.errorType);
    const lowerNativeErrorMessage = nativeErrorMessage?.toLowerCase() ?? '';

    if (httpStatus !== undefined) {
        return createPlaybackDiagnostic({
            code: DiagnosticCode.NetworkError,
            source: DiagnosticSource.Native,
            metadata,
            nativeErrorCode,
            nativeErrorMessage,
            httpStatus,
            nativeErrorType,
        });
    }

    if (nativeErrorCode === NETWORK_ERROR_CODE) {
        // Native MediaError details are often opaque for browser security
        // failures. Only classify browser access when the runtime exposes a
        // concrete CORS/mixed-content/CSP-style message.
        const browserAccess = isBrowserAccessFailure(lowerNativeErrorMessage);
        return createPlaybackDiagnostic({
            code: browserAccess
                ? DiagnosticCode.BrowserAccessError
                : DiagnosticCode.NetworkError,
            source: DiagnosticSource.Native,
            metadata,
            nativeErrorCode,
            nativeErrorMessage,
            nativeErrorType,
            // 3R-SAUT-BLOQUE-SANS-MESSAGE-F4: a jump in a film this app read,
            // its provider answering 403 or 502, or cutting each connection
            // (Chromium gives up after 31 s): it stopped coming, as for a 4.
            sourceReadBefore:
                !browserAccess && context.sourceReadBefore === true,
        });
    }

    if (nativeErrorCode === DECODE_ERROR_CODE) {
        return createPlaybackDiagnostic({
            code: DiagnosticCode.MediaDecodeError,
            source: DiagnosticSource.Native,
            metadata,
            nativeErrorCode,
            nativeErrorMessage,
            nativeErrorType,
        });
    }

    // 3R-DIAG-CONTENEUR-PAR-EXTENSION-F5: Chromium says « not supported » (4)
    // for a server refusing the connection as for a container it cannot read
    // (measured in Aurora's Electron 43 on 10 Dec 2026: a refused .mkv and an
    // unreadable one both give 4 — `notes/fenetre-4-travail/nuit-10dec/
    // lecteur-mkv/mesure-chromium`). A source this app already read is a
    // container the browser reads: what failed is fetching it again.
    if (nativeErrorCode === SOURCE_NOT_SUPPORTED_CODE) {
        const readBefore = context.sourceReadBefore === true;
        return createPlaybackDiagnostic({
            code: readBefore
                ? DiagnosticCode.NetworkError
                : isLikelyContainerIssue(metadata)
                  ? DiagnosticCode.UnsupportedContainer
                  : DiagnosticCode.UnknownPlaybackError,
            source: DiagnosticSource.Native,
            metadata,
            nativeErrorCode,
            nativeErrorMessage,
            nativeErrorType,
            sourceReadBefore: readBefore,
        });
    }

    return createPlaybackDiagnostic({
        code: DiagnosticCode.UnknownPlaybackError,
        source: DiagnosticSource.Native,
        metadata,
        nativeErrorCode,
        nativeErrorMessage,
        nativeErrorType,
    });
}

/**
 * 3R-SAUT-BLOQUE-SANS-MESSAGE-F4: a film that played, stuck without a byte
 * for `stalledSeconds` while it wanted to play — after a jump, or once what it
 * held ran out. A provider that refuses or cuts each connection leaves
 * Chromium retrying without ever an error (measured in Aurora's Electron 43
 * on 10 Dec 2026: `notes/fenetre-4-travail/nuit-10dec/lecteur-mkv/
 * mesure-chromium`): the source this app already read stopped coming.
 */
export function classifyNativePlaybackStall(
    metadata: PlaybackSourceMetadata,
    stalledSeconds: number
): PlaybackDiagnostic {
    return {
        ...createPlaybackDiagnostic({
            code: DiagnosticCode.NetworkError,
            source: DiagnosticSource.Native,
            metadata,
            sourceReadBefore: true,
        }),
        stalledSeconds,
    };
}

export function classifyHlsPlaybackIssue(
    evidence: HlsPlaybackEvidence,
    metadata: PlaybackSourceMetadata
): PlaybackDiagnostic | null {
    if (evidence.disposition === HlsPlaybackDisposition.Recoverable) {
        return null;
    }

    return createPlaybackDiagnostic({
        code: getHlsPlaybackDiagnosticCode(evidence),
        source: DiagnosticSource.Hls,
        metadata,
        httpStatus: evidence.httpStatus,
        hls: evidence,
    });
}

export function classifyMpegTsPlaybackIssue(
    evidence: MpegTsPlaybackEvidence,
    metadata: PlaybackSourceMetadata
): PlaybackDiagnostic {
    return createPlaybackDiagnostic({
        code: getMpegTsPlaybackDiagnosticCode(evidence),
        source: DiagnosticSource.MpegTs,
        metadata,
        httpStatus: evidence.httpStatus,
        mpegTs: evidence,
    });
}

export type MediaTypeSupportProbe = (mimeType: string) => boolean | undefined;

export function classifyUnsupportedHlsManifestCodecs(
    metadata: PlaybackSourceMetadata,
    isTypeSupported: MediaTypeSupportProbe
): PlaybackDiagnostic | null {
    if (!hasCodecs(metadata)) {
        return null;
    }

    const codecList = [...metadata.videoCodecs, ...metadata.audioCodecs];
    const mimeType = `video/mp4; codecs="${codecList.join(',')}"`;

    if (isTypeSupported(mimeType) !== false) {
        return null;
    }

    return createPlaybackDiagnostic({
        code: DiagnosticCode.UnsupportedCodec,
        source: DiagnosticSource.Source,
        metadata,
        details: mimeType,
    });
}

export function createPlaybackDiagnostic(options: {
    readonly code: PlaybackDiagnosticCode;
    readonly source: PlaybackDiagnosticSource;
    readonly metadata: PlaybackSourceMetadata;
    readonly runtimeSupport?: PlaybackRuntimeSupport;
    readonly details?: string;
    readonly nativeErrorCode?: number;
    readonly nativeErrorMessage?: string;
    readonly httpStatus?: number;
    readonly nativeErrorType?: string;
    readonly hls?: HlsPlaybackEvidence;
    readonly mpegTs?: MpegTsPlaybackEvidence;
    readonly shaka?: ShakaPlaybackEvidence;
    readonly sourceReadBefore?: boolean;
}): PlaybackDiagnostic {
    const {
        code,
        source,
        metadata,
        runtimeSupport,
        details,
        nativeErrorCode,
        nativeErrorMessage,
        httpStatus,
        nativeErrorType,
        hls,
        mpegTs,
        shaka,
        sourceReadBefore,
    } = options;

    return {
        code,
        source,
        ...(metadata.drmSystems?.length
            ? { drmSystems: metadata.drmSystems }
            : {}),
        sourceUrl: metadata.url,
        container: metadata.container,
        mimeType: metadata.mimeType,
        player: metadata.player,
        audioCodecs: metadata.audioCodecs,
        videoCodecs: metadata.videoCodecs,
        runtimeSupport,
        details: details || undefined,
        nativeErrorCode,
        nativeErrorMessage,
        httpStatus,
        nativeErrorType,
        hls,
        mpegTs,
        shaka,
        ...(sourceReadBefore ? { sourceReadBefore: true as const } : {}),
    };
}

function getMpegTsPlaybackDiagnosticCode(
    evidence: MpegTsPlaybackEvidence
): PlaybackDiagnosticCode {
    switch (evidence.failure) {
        // 9b: a truncated stream is a connection closed before the end — the
        // network gone, or the provider dropping the stream —, not a decoder
        // failing.
        case MpegTsPlaybackFailure.Http:
        case MpegTsPlaybackFailure.Timeout:
        case MpegTsPlaybackFailure.Network:
        case MpegTsPlaybackFailure.TruncatedStream:
            return DiagnosticCode.NetworkError;
        case MpegTsPlaybackFailure.MediaSource:
            return DiagnosticCode.MediaDecodeError;
        case MpegTsPlaybackFailure.Codec:
            return DiagnosticCode.UnsupportedCodec;
        case MpegTsPlaybackFailure.Format:
            return evidence.engineDetails ===
                MpegTsPlaybackEngineDetails.FormatUnsupported
                ? DiagnosticCode.UnsupportedContainer
                : DiagnosticCode.MediaDecodeError;
        default:
            return DiagnosticCode.UnknownPlaybackError;
    }
}

function getNativeHttpStatus(status: unknown): number | undefined {
    return typeof status === 'number' &&
        Number.isInteger(status) &&
        status >= 400 &&
        status <= 599
        ? status
        : undefined;
}

function getNativeErrorType(errorType: unknown): string | undefined {
    return typeof errorType === 'string' &&
        NATIVE_ERROR_TYPE_PATTERN.test(errorType)
        ? errorType
        : undefined;
}

function hasCodecs(metadata: PlaybackSourceMetadata): boolean {
    return metadata.audioCodecs.length > 0 || metadata.videoCodecs.length > 0;
}
