import {
    PlaybackRuntimeSupport,
    SHAKA_ERROR_CODE,
    type PlaybackDiagnostic,
} from '@iptvnator/playback/util';

/** Read evidence only from the engine that owns this diagnostic. */
export function getDiagnosticEvidence(issue: PlaybackDiagnostic) {
    switch (issue.source) {
        case 'shaka':
            return issue.shaka;
        case 'hls':
            return issue.hls;
        case 'vhs':
            return issue.vhs;
        case 'mpegts':
            return issue.mpegTs;
        default:
            return undefined;
    }
}

/** The HTTP status the server answered, read from the engine that failed;
 * none when no server answered (the network cut). */
export function getDiagnosticHttpStatus(
    issue: PlaybackDiagnostic
): number | undefined {
    return getDiagnosticEvidence(issue)?.httpStatus ?? issue.httpStatus;
}

/** 429 Too Many Requests, 503 Service Unavailable, and 512 — the status
 * Xtream panels send when an account already uses all its connections. */
const SERVER_BUSY_HTTP_STATUSES: ReadonlySet<number> = new Set([429, 503, 512]);

/** A status a saturated provider answers (also read by the live recovery,
 * which waits longer before asking it again). */
export function isServerBusyHttpStatus(status: number | undefined): boolean {
    return status !== undefined && SERVER_BUSY_HTTP_STATUSES.has(status);
}

/** A provider that refused this playback because it is saturated, read from
 * the HTTP status of the engine that failed (idea 11). */
export function isServerBusyDiagnostic(issue: PlaybackDiagnostic): boolean {
    return (
        issue.code === 'network-error' &&
        isServerBusyHttpStatus(getDiagnosticHttpStatus(issue))
    );
}

/** Source DRM declarations alone never select a failure explanation. */
export function getDiagnosticSummaryKey(
    issue: PlaybackDiagnostic
): string | undefined {
    const prefix = 'PLAYBACK_DIAGNOSTICS.';
    if (
        issue.code === 'drm-or-encryption' &&
        issue.runtimeSupport ===
            PlaybackRuntimeSupport.DrmConfigurationUnsupported
    ) {
        return prefix + 'DRM_CONFIGURATION_UNSUPPORTED';
    }
    if (issue.source === 'shaka' && issue.shaka?.category === 'drm') {
        switch (issue.shaka.engineCode) {
            case SHAKA_ERROR_CODE.REQUESTED_KEY_SYSTEM_CONFIG_UNAVAILABLE:
                return prefix + 'DRM_CONFIGURATION_UNAVAILABLE';
            case SHAKA_ERROR_CODE.LICENSE_REQUEST_FAILED:
                return prefix + 'LICENSE_REQUEST_FAILED';
            case SHAKA_ERROR_CODE.LICENSE_RESPONSE_REJECTED:
                return prefix + 'LICENSE_RESPONSE_REJECTED';
            case SHAKA_ERROR_CODE.NO_LICENSE_SERVER_GIVEN:
                return prefix + 'LICENSE_SERVER_MISSING';
        }
    }
    const evidence = getDiagnosticEvidence(issue);
    const status = evidence?.httpStatus ?? issue.httpStatus;
    if (
        issue.code === 'network-error' &&
        evidence?.stage === 'segment' &&
        (status === 401 || status === 403)
    ) {
        return prefix + 'SEGMENT_ACCESS_DENIED';
    }
    if (issue.code === 'network-error' && evidence?.stage === 'license') {
        return prefix + 'LICENSE_REQUEST_FAILED';
    }
    return undefined;
}
