import type { ErrorData, ManifestParsedData } from 'hls.js';
import {
    InlinePlaybackPlayer,
    PlaybackDiagnosticCode,
    PlaybackDiagnosticSource,
    type PlaybackDiagnostic,
    type PlaybackSourceMetadata,
    classifyHlsPlaybackIssue,
    classifyMpegTsPlaybackIssue,
    classifyUnsupportedHlsManifestCodecs,
    createHlsPlaybackEvidence,
    createMpegTsPlaybackEvidence,
    createPlaybackDiagnostic,
    createPlaybackSourceMetadata,
    collectPlaybackCodecs,
    type PlaybackCodecTrack,
} from '@iptvnator/playback/util';
import { isBrowserMediaTypeSupported } from '../web-video-support/browser-media-type-support';

/**
 * HTML5-player diagnostics glue extracted from the component: builds source
 * metadata and turns engine error payloads into emitted playback issues.
 */

export function createHtml5SourceMetadata(
    url: string,
    mimeType?: string,
    audioCodecs: readonly string[] = [],
    videoCodecs: readonly string[] = []
): PlaybackSourceMetadata {
    return createPlaybackSourceMetadata({
        url,
        mimeType,
        player: InlinePlaybackPlayer.Html5,
        audioCodecs,
        videoCodecs,
    });
}

/**
 * A channel the phone app let go while it was hidden, and that does not start
 * again: its place is taken, or its account stays silent. Told without the
 * player's moment, which would say « paused »: the app paused it, not him.
 */
export function emitChannelNotReopened(
    url: string,
    emitPlaybackIssue: (issue: PlaybackDiagnostic) => void
): void {
    emitPlaybackIssue(
        createPlaybackDiagnostic({
            code: PlaybackDiagnosticCode.NetworkError,
            source: PlaybackDiagnosticSource.Source,
            metadata: createHtml5SourceMetadata(url),
            details: 'Let go while the phone app was hidden',
        })
    );
}

export function emitUnsupportedHlsManifestCodecs(
    url: string,
    data: ManifestParsedData,
    emitPlaybackIssue: (issue: PlaybackDiagnostic) => void
): void {
    const metadata = createHtml5SourceMetadata(
        url,
        'application/x-mpegURL',
        data.levels
            .map((level) => level.audioCodec)
            .filter((codec): codec is string => Boolean(codec)),
        data.levels
            .map((level) => level.videoCodec)
            .filter((codec): codec is string => Boolean(codec))
    );
    const issue = classifyUnsupportedHlsManifestCodecs(
        metadata,
        isBrowserMediaTypeSupported
    );
    if (issue) {
        emitPlaybackIssue(issue);
    }
}

export function emitFatalHlsPlaybackError(
    url: string,
    data: ErrorData,
    emitPlaybackIssue: (issue: PlaybackDiagnostic) => void,
    levels: readonly PlaybackCodecTrack[] = []
): void {
    const codecs = collectPlaybackCodecs(levels);
    const issue = classifyHlsPlaybackIssue(
        createHlsPlaybackEvidence(data),
        createHtml5SourceMetadata(
            url,
            'application/x-mpegURL',
            codecs.audioCodecs,
            codecs.videoCodecs
        )
    );
    if (!issue) {
        return;
    }

    emitPlaybackIssue(issue);
}

export function emitMpegTsPlaybackError(
    url: string,
    error: { type: unknown; details: unknown; info: unknown },
    emitPlaybackIssue: (issue: PlaybackDiagnostic) => void,
    mediaInfo: unknown = {}
): void {
    const codecs = collectPlaybackCodecs([mediaInfo]);
    emitPlaybackIssue(
        classifyMpegTsPlaybackIssue(
            createMpegTsPlaybackEvidence(error.type, error.details, error.info),
            createHtml5SourceMetadata(
                url,
                'video/mp2t',
                codecs.audioCodecs,
                codecs.videoCodecs
            )
        )
    );
}
