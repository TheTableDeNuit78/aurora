import {
    createPlaybackTargetCapabilities,
    recommendPlaybackRecovery,
    resolvePlaybackSourceKind,
    type PlaybackDiagnostic,
    type PlaybackRecommendation,
    type PlaybackRecommendationContext,
} from '@iptvnator/playback/util';
import type { ResolvedPortalPlayback } from '@iptvnator/shared/interfaces';
import type { PlaybackBinding } from './playback-recovery-session';

/**
 * The card after a failure, from the shared policy as it is: HTML5 is the one
 * player (3R-LECTEURS-HTML5-SEUL-F5), so nothing is re-ranked.
 */
export function createWebPlayerRecommendations(options: {
    readonly diagnostic: PlaybackDiagnostic | null;
    readonly binding: PlaybackBinding | null;
    readonly isLive: boolean;
    readonly alternativeSourceCount: number;
}): readonly PlaybackRecommendation[] {
    if (!options.diagnostic || !options.binding) {
        return [];
    }
    const sourceKind = resolvePlaybackSourceKind(options.diagnostic);
    const context: PlaybackRecommendationContext = {
        diagnostic: options.diagnostic,
        activeTarget: options.binding.target,
        targetCapabilities: createPlaybackTargetCapabilities({ sourceKind }),
        source: { kind: sourceKind, isLive: options.isLive },
        alternativeSourceCount: options.alternativeSourceCount,
    };
    return recommendPlaybackRecovery(context);
}

export function isPlaybackExternallyTransferable(
    playback: ResolvedPortalPlayback
): boolean {
    return playback.drm === undefined;
}
