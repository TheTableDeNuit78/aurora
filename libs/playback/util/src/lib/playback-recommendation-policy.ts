import type { ExternalPlayerName } from '@iptvnator/shared/interfaces';
import { MpegTsPlaybackFailure } from './diagnostics/mpegts-playback-evidence.model';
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
    type PlaybackRecommendationTarget,
} from './playback-recommendation.model';
import {
    createPlaybackCapabilityIndex,
    hasAvailableCapability,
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
    const seenTargets = new Set<PlaybackRecommendationTarget>();
    const candidates = buildCandidates(context, capabilityIndex).filter(
        isCandidate
    );
    const filtered = candidates.filter((candidate) => {
        if (candidate.action !== 'player') {
            return true;
        }
        if (
            candidate.target === context.activeTarget ||
            context.attemptedTargets.has(candidate.target) ||
            seenTargets.has(candidate.target) ||
            !hasAvailableCapability(capabilityIndex, candidate.target)
        ) {
            return false;
        }
        if (
            isExternalTarget(candidate.target) &&
            !canTransferExternally(context)
        ) {
            return false;
        }
        seenTargets.add(candidate.target);
        return true;
    });

    return filtered.slice(0, 3).map((candidate, index) => ({
        ...candidate,
        priority: index === 0 ? 'primary' : 'secondary',
    }));
}

function buildCandidates(
    context: PlaybackRecommendationContext,
    capabilityIndex: PlaybackCapabilityIndex | null
): readonly (PlaybackRecommendationCandidate | null)[] {
    if (isTruncatedStream(context)) {
        // 9b: a stream cut mid-way — the network gone, or the provider
        // closing it. Try again first; MPV and VLC stay, since they open the
        // stream over their own connection (no claim they reconnect alone).
        return [
            retryTransient(),
            alternative(context),
            external('mpv', PlaybackRecommendationReason.ExternalOwnConnection),
            external('vlc', PlaybackRecommendationReason.ExternalOwnConnection),
        ];
    }

    if (hasPlayerRecoveryEvidence(context) && capabilityIndex === null) {
        return [retryUnknown(), alternative(context)];
    }

    if (isShakaBrowserUnsupported(context)) {
        return [
            externalCodecSupport('mpv'),
            externalCodecSupport('vlc'),
            alternative(context),
        ];
    }

    switch (context.diagnostic.code) {
        case PlaybackDiagnosticCode.NetworkError:
            return [retryTransient(), alternative(context)];
        case PlaybackDiagnosticCode.BrowserAccessError:
            return [
                external(
                    'mpv',
                    PlaybackRecommendationReason.ExternalBrowserAccess
                ),
                external(
                    'vlc',
                    PlaybackRecommendationReason.ExternalBrowserAccess
                ),
                alternative(context),
            ];
        // C318 c: the HTML5 player is the one inline engine, so a decode error
        // offers no other inline one (Video.js's VHS was the other).
        case PlaybackDiagnosticCode.UnsupportedCodec:
        case PlaybackDiagnosticCode.UnsupportedContainer:
        case PlaybackDiagnosticCode.MediaDecodeError:
            return [
                externalCodecSupport('mpv'),
                externalCodecSupport('vlc'),
                alternative(context),
            ];
        case PlaybackDiagnosticCode.DrmOrEncryption:
            return [
                alternative(context),
                external('mpv', PlaybackRecommendationReason.CompatibleDrmPath),
                external('vlc', PlaybackRecommendationReason.CompatibleDrmPath),
            ];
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

function externalCodecSupport(
    target: ExternalPlayerName
): PlaybackRecommendationCandidate {
    return external(
        target,
        PlaybackRecommendationReason.ExternalCodecOrContainerSupport
    );
}

function external(
    target: ExternalPlayerName,
    reason: PlaybackRecommendationCandidate['reason']
): PlaybackRecommendationCandidate {
    return { action: 'player', target, reason };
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
        isShakaBrowserUnsupported(context) ||
        isTruncatedStream(context)
    );
}

function isTruncatedStream(context: PlaybackRecommendationContext): boolean {
    return (
        context.diagnostic.code === PlaybackDiagnosticCode.NetworkError &&
        context.diagnostic.mpegTs?.failure ===
            MpegTsPlaybackFailure.TruncatedStream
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

function isExternalTarget(
    target: PlaybackRecommendationTarget
): target is ExternalPlayerName {
    return target === 'mpv' || target === 'vlc';
}

function canTransferExternally(
    context: PlaybackRecommendationContext
): boolean {
    return (
        context.source.drm !== 'untransferable' &&
        context.source.externalTransferable
    );
}

function isCandidate(
    candidate: PlaybackRecommendationCandidate | null
): candidate is PlaybackRecommendationCandidate {
    return candidate !== null;
}
