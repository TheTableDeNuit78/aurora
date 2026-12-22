import {
    type PlaybackDiagnostic,
    PlaybackDiagnosticCode,
    getLikelyBrowserUnsupportedCodecLabels,
} from '@iptvnator/playback/util';
import {
    getDiagnosticSummaryKey,
    isServerBusyDiagnostic,
} from './playback-diagnostic-summary.util';
import { getDiagnosticEvidenceDetails } from './playback-diagnostic-evidence-view.util';

const UNTRANSFERABLE_EXTERNAL_RECOVERY_COPY_CODES: ReadonlySet<
    PlaybackDiagnostic['code']
> = new Set([
    PlaybackDiagnosticCode.BrowserAccessError,
    PlaybackDiagnosticCode.UnsupportedCodec,
    PlaybackDiagnosticCode.UnsupportedContainer,
    PlaybackDiagnosticCode.MediaDecodeError,
]);

export type PlaybackDiagnosticDetail = {
    readonly labelKey: string;
    readonly value: string;
    readonly valueKey?: string;
};

export function getDiagnosticTitleKey(issue: PlaybackDiagnostic): string {
    return `${getDiagnosticTranslationBase(issue)}.TITLE`;
}

/**
 * C179 (Hugo, 29 Nov 2026 at 02:27: « s'il y a déjà une personne dessus,
 * mettre du coup le message. Pour dire qu'il y a quelqu'un sur le
 * compte »): a stream the provider refused while the host found somebody
 * else on the account. A network failure only: a codec, DRM or decode error
 * had bytes.
 */
export const ACCOUNT_IN_USE = 'PLAYBACK_DIAGNOSTICS.ACCOUNT_IN_USE';

/**
 * C425 B (Hugo, 9 Dec 2026 at 02:10: « le film ne marche pas »): the host's
 * provider answers this film or episode without a byte — the cause, said
 * instead of the engine's guess (« conteneur… ouvre-le dans VLC »).
 */
export const PROVIDER_SILENT = 'PLAYBACK_DIAGNOSTICS.PROVIDER_SILENT';

/**
 * 3R-PC-REPRENDRE-CONTENEUR-F5 (Hugo, 10 Dec 2026 at 02:24: « j'ai le meme
 * probleme sur pc quand je fais juste reprendre »): the host asked the
 * provider's server after the failure, and it let no connection in — the
 * cause, said, never the file's container.
 */
export const PROVIDER_UNREACHABLE = 'PLAYBACK_DIAGNOSTICS.PROVIDER_UNREACHABLE';

export function namesAccountInUse(
    issue: PlaybackDiagnostic,
    accountInUse: boolean
): boolean {
    return accountInUse && issue.code === PlaybackDiagnosticCode.NetworkError;
}

export function getDiagnosticDescriptionKey(
    issue: PlaybackDiagnostic,
    isDesktop: boolean,
    playbackExternallyTransferable: boolean
): string {
    const summary = getDiagnosticSummaryKey(issue);
    if (summary) return summary;
    if (
        !playbackExternallyTransferable &&
        UNTRANSFERABLE_EXTERNAL_RECOVERY_COPY_CODES.has(issue.code)
    ) {
        return 'PLAYBACK_DIAGNOSTICS.UNTRANSFERABLE_DESCRIPTION';
    }

    if (
        issue.code === PlaybackDiagnosticCode.BrowserAccessError &&
        !isDesktop
    ) {
        return 'PLAYBACK_DIAGNOSTICS.BROWSER_ACCESS_ERROR.PWA_DESCRIPTION';
    }

    return `${getDiagnosticTranslationBase(issue)}.DESCRIPTION`;
}

export function getDiagnosticMeta(issue: PlaybackDiagnostic): string {
    if (issue.httpStatus !== undefined) {
        return `HTTP ${issue.httpStatus}`;
    }

    const codecs = [...issue.videoCodecs, ...issue.audioCodecs].join(', ');
    if (codecs) {
        return codecs;
    }

    return issue.container || issue.mimeType || '';
}

export function getDiagnosticCodecHint(issue: PlaybackDiagnostic): string {
    return getLikelyBrowserUnsupportedCodecLabels(issue).join(', ');
}

export function getDiagnosticDetails(
    issue: PlaybackDiagnostic
): readonly PlaybackDiagnosticDetail[] {
    return [
        {
            labelKey: 'PLAYBACK_DIAGNOSTICS.DETAIL_CODE',
            value: issue.code,
        },
        {
            labelKey: 'PLAYBACK_DIAGNOSTICS.DETAIL_PLAYER',
            value: formatPlayer(issue.player),
        },
        {
            labelKey: 'PLAYBACK_DIAGNOSTICS.DETAIL_SOURCE',
            value: formatDiagnosticSource(issue.source),
            ...diagnosticSourceValueKey(issue.source),
        },
        ...getDiagnosticEvidenceDetails(issue),
        {
            labelKey: 'PLAYBACK_DIAGNOSTICS.DETAIL_CONTAINER',
            value: issue.container,
        },
        {
            labelKey: 'PLAYBACK_DIAGNOSTICS.DETAIL_MIME_TYPE',
            value: issue.mimeType ?? '',
        },
        {
            labelKey: 'PLAYBACK_DIAGNOSTICS.DETAIL_VIDEO_CODECS',
            value: issue.videoCodecs.join(', '),
        },
        {
            labelKey: 'PLAYBACK_DIAGNOSTICS.DETAIL_AUDIO_CODECS',
            value: issue.audioCodecs.join(', '),
        },
        {
            labelKey: 'PLAYBACK_DIAGNOSTICS.DETAIL_NATIVE_ERROR_CODE',
            value: issue.nativeErrorCode?.toString() ?? '',
        },
        {
            labelKey: 'PLAYBACK_DIAGNOSTICS.DETAIL_NATIVE_ERROR_MESSAGE',
            value:
                issue.mpegTs || issue.shaka
                    ? ''
                    : (issue.nativeErrorMessage ?? ''),
        },
        {
            labelKey: 'PLAYBACK_DIAGNOSTICS.DETAIL_ERROR_DETAILS',
            value: formatDiagnosticErrorDetails(issue),
        },
    ].filter(({ value }) => value.trim().length > 0);
}

function formatDiagnosticErrorDetails(issue: PlaybackDiagnostic): string {
    if (issue.mpegTs) {
        return [
            `stage=${issue.mpegTs.stage}`,
            `failure=${issue.mpegTs.failure}`,
            `type=${issue.mpegTs.engineType}`,
            `details=${issue.mpegTs.engineDetails}`,
            `disposition=${issue.mpegTs.disposition}`,
            issue.mpegTs.httpStatus === undefined
                ? ''
                : `HTTP ${issue.mpegTs.httpStatus}`,
        ]
            .filter((value) => value.length > 0)
            .join(' · ');
    }

    if (issue.shaka) {
        return [
            `stage=${issue.shaka.stage}`,
            `failure=${issue.shaka.failure}`,
            `severity=${issue.shaka.severity}`,
            `category=${issue.shaka.category}`,
            `code=${issue.shaka.engineCode}`,
            `disposition=${issue.shaka.disposition}`,
            issue.shaka.httpStatus === undefined
                ? ''
                : `HTTP ${issue.shaka.httpStatus}`,
        ]
            .filter((value) => value.length > 0)
            .join(' · ');
    }

    if (issue.hls) {
        return [
            `stage=${issue.hls.stage}`,
            `failure=${issue.hls.failure}`,
            `type=${issue.hls.engineType}`,
            `details=${issue.hls.engineDetails}`,
            `disposition=${issue.hls.disposition}`,
            issue.hls.httpStatus === undefined
                ? ''
                : `HTTP ${issue.hls.httpStatus}`,
        ]
            .filter((value) => value.length > 0)
            .join(' · ');
    }

    return [
        issue.httpStatus !== undefined ? `HTTP ${issue.httpStatus}` : '',
        issue.nativeErrorType ?? '',
        issue.details ?? '',
    ]
        .filter((value) => value.trim().length > 0)
        .join(' · ');
}

function getDiagnosticTranslationBase(issue: PlaybackDiagnostic): string {
    switch (issue.code) {
        case PlaybackDiagnosticCode.UnsupportedContainer:
            return 'PLAYBACK_DIAGNOSTICS.UNSUPPORTED_CONTAINER';
        case PlaybackDiagnosticCode.UnsupportedCodec:
            return 'PLAYBACK_DIAGNOSTICS.UNSUPPORTED_CODEC';
        case PlaybackDiagnosticCode.MediaDecodeError:
            return 'PLAYBACK_DIAGNOSTICS.MEDIA_DECODE_ERROR';
        case PlaybackDiagnosticCode.NetworkError:
            if (isServerBusyDiagnostic(issue))
                return 'PLAYBACK_DIAGNOSTICS.SERVER_BUSY';
            // 3R-DIAG-CONTENEUR-PAR-EXTENSION-F5: a film this app already
            // read, its provider no longer sending it — the cause, said.
            return issue.sourceReadBefore
                ? 'PLAYBACK_DIAGNOSTICS.SOURCE_STOPPED'
                : 'PLAYBACK_DIAGNOSTICS.NETWORK_ERROR';
        case PlaybackDiagnosticCode.BrowserAccessError:
            return 'PLAYBACK_DIAGNOSTICS.BROWSER_ACCESS_ERROR';
        case PlaybackDiagnosticCode.DrmOrEncryption:
            return 'PLAYBACK_DIAGNOSTICS.DRM_OR_ENCRYPTION';
        case PlaybackDiagnosticCode.UnknownPlaybackError:
        default:
            return 'PLAYBACK_DIAGNOSTICS.UNKNOWN_PLAYBACK_ERROR';
    }
}

function formatPlayer(player: PlaybackDiagnostic['player']): string {
    switch (player) {
        case 'html5':
            return 'HTML5';
        default:
            return '';
    }
}

/**
 * 3R-DETAILS-TECHNIQUES-ANGLAIS-F4: the two origins written as English
 * phrases (« Native media element », « Stream metadata ») are shown in the
 * app's language, like the failure stage; the engines' own names (HLS.js,
 * mpegts.js, Shaka Player) stay as they are. The copied report reads the
 * diagnostic itself, never this: it keeps the raw source.
 */
const SOURCE_VALUE_KEYS: Partial<Record<PlaybackDiagnostic['source'], string>> =
    {
        native: 'PLAYBACK_DIAGNOSTICS.ORIGIN_NATIVE',
        source: 'PLAYBACK_DIAGNOSTICS.ORIGIN_STREAM_INFO',
    };

function diagnosticSourceValueKey(source: PlaybackDiagnostic['source']): {
    readonly valueKey?: string;
} {
    const valueKey = SOURCE_VALUE_KEYS[source];
    return valueKey ? { valueKey } : {};
}

function formatDiagnosticSource(source: PlaybackDiagnostic['source']): string {
    switch (source) {
        case 'hls':
            return 'HLS.js';
        case 'mpegts':
            return 'mpegts.js';
        case 'native':
            return 'Native media element';
        case 'shaka':
            return 'Shaka Player';
        case 'source':
            return 'Stream metadata';
        default:
            return source;
    }
}
