import {
    PlaybackDiagnosticCode,
    PlaybackDiagnosticSource,
    PlaybackRuntimeSupport,
} from './diagnostics/playback-diagnostics.model';
import {
    PlaybackRecommendationReason,
    PlaybackSourceKind,
    type PlaybackRecommendation,
    type PlaybackRecommendationContext,
} from './playback-recommendation.model';
import {
    createPlaybackCapabilityIndex,
    type PlaybackCapabilityIndex,
} from './playback-recommendation-capabilities';

type WithoutPriority<T> = T extends unknown ? Omit<T, 'priority'> : never;

type PlaybackRecommendationCandidate = WithoutPriority<PlaybackRecommendation>;

export function recommendPlaybackRecovery(
    context: PlaybackRecommendationContext
): readonly PlaybackRecommendation[] {
    const capabilityIndex = hasPlayerRecoveryEvidence(context)
        ? createPlaybackCapabilityIndex(context)
        : null;
    const filtered = buildCandidates(context, capabilityIndex).filter(
        isCandidate
    );

    return filtered.slice(0, 3).map((candidate, index) => ({
        ...candidate,
        priority: index === 0 ? 'primary' : 'secondary',
    }));
}

function buildCandidates(
    context: PlaybackRecommendationContext,
    capabilityIndex: PlaybackCapabilityIndex | null
): readonly (PlaybackRecommendationCandidate | null)[] {
    if (hasPlayerRecoveryEvidence(context) && capabilityIndex === null) {
        // Retrying lifts no encryption, even with an unusable capability list.
        return context.diagnostic.code ===
            PlaybackDiagnosticCode.DrmOrEncryption
            ? [alternative(context)]
            : [retryUnknown(), alternative(context)];
    }

    // 3R-LECTEURS-HTML5-SEUL-F5: the HTML5 player alone stays (Hugo, 3 Dec
    // 2026), so no case offers MPV or VLC. When this browser cannot play the
    // source (Shaka, browser access, codec, container, decode), another
    // source comes first, since the same one fails the same way; Retry
    // after it. An unusable capability list (above) keeps Retry first,
    // except for DRM (another source alone).
    if (isShakaBrowserUnsupported(context)) {
        return [alternative(context), retryUnknown()];
    }

    switch (context.diagnostic.code) {
        // 9b: a stream cut mid-way (the network gone, or the provider closing
        // it) is a NetworkError too: try again first, then another source.
        case PlaybackDiagnosticCode.NetworkError:
            return [retryTransient(), alternative(context)];
        case PlaybackDiagnosticCode.BrowserAccessError:
            return [alternative(context), retryUnknown()];
        // C318 c: the HTML5 player is the one inline engine, so a codec,
        // container or decode error offers no other player — another source,
        // then Retry.
        case PlaybackDiagnosticCode.UnsupportedCodec:
        case PlaybackDiagnosticCode.UnsupportedContainer:
        case PlaybackDiagnosticCode.MediaDecodeError:
            return [alternative(context), retryUnknown()];
        // Retrying lifts no encryption: another source alone.
        case PlaybackDiagnosticCode.DrmOrEncryption:
            return [alternative(context)];
        case PlaybackDiagnosticCode.UnknownPlaybackError:
        default:
            return [retryUnknown(), alternative(context)];
    }
}

function retryTransient(): PlaybackRecommendationCandidate {
    return {
        action: 'retry',
        reason: PlaybackRecommendationReason.RetryTransientFailure,
    };
}

function retryUnknown(): PlaybackRecommendationCandidate {
    return {
        action: 'retry',
        reason: PlaybackRecommendationReason.RetryUnknownFailure,
    };
}

function alternative(
    context: PlaybackRecommendationContext
): PlaybackRecommendationCandidate | null {
    return !Number.isSafeInteger(context.alternativeSourceCount) ||
        context.alternativeSourceCount <= 0
        ? null
        : {
              action: 'alternative-source',
              reason: PlaybackRecommendationReason.AlternativeSourceAvailable,
          };
}

function isPlayerOrientedDiagnostic(
    code: PlaybackRecommendationContext['diagnostic']['code']
): boolean {
    return (
        code === PlaybackDiagnosticCode.BrowserAccessError ||
        code === PlaybackDiagnosticCode.UnsupportedCodec ||
        code === PlaybackDiagnosticCode.UnsupportedContainer ||
        code === PlaybackDiagnosticCode.MediaDecodeError ||
        code === PlaybackDiagnosticCode.DrmOrEncryption
    );
}

function hasPlayerRecoveryEvidence(
    context: PlaybackRecommendationContext
): boolean {
    return (
        isPlayerOrientedDiagnostic(context.diagnostic.code) ||
        isShakaBrowserUnsupported(context)
    );
}

function isShakaBrowserUnsupported(
    context: PlaybackRecommendationContext
): boolean {
    return (
        context.diagnostic.code ===
            PlaybackDiagnosticCode.UnknownPlaybackError &&
        context.diagnostic.source === PlaybackDiagnosticSource.Shaka &&
        context.diagnostic.runtimeSupport ===
            PlaybackRuntimeSupport.ShakaBrowserUnsupported &&
        context.source.kind === PlaybackSourceKind.Dash
    );
}

function isCandidate(
    candidate: PlaybackRecommendationCandidate | null
): candidate is PlaybackRecommendationCandidate {
    return candidate !== null;
}
