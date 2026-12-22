import {
    InlinePlaybackPlayer,
    createPlaybackTargetCapabilities,
    recommendPlaybackRecovery,
    resolvePlaybackSourceKind,
    type PlaybackDiagnostic,
    type PlaybackRecommendation,
    type PlaybackRecommendationContext,
} from '@iptvnator/playback/util';
import {
    VideoPlayer,
    type ResolvedPortalPlayback,
} from '@iptvnator/shared/interfaces';
import type { PlaybackBinding } from './playback-recovery-session';

/**
 * The card after a failure, from the shared policy as it is: HTML5 is the one
 * player (3R-LECTEURS-HTML5-SEUL-F5), so nothing is re-ranked and no MPV or
 * VLC is ever reported available — the view never launches them itself.
 */
export function createWebPlayerRecommendations(options: {
    readonly diagnostic: PlaybackDiagnostic | null;
    readonly binding: PlaybackBinding | null;
    readonly playbackExternallyTransferable: boolean;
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
        targetCapabilities: createPlaybackTargetCapabilities({
            sourceKind,
            managedExternalPlayersAvailable: false,
        }),
        source: {
            kind: sourceKind,
            isLive: options.isLive,
            drm: options.playbackExternallyTransferable
                ? 'none'
                : 'untransferable',
            externalTransferable: options.playbackExternallyTransferable,
        },
        alternativeSourceCount: options.alternativeSourceCount,
    };
    return recommendPlaybackRecovery(context);
}

export function isPlaybackExternallyTransferable(
    playback: ResolvedPortalPlayback
): boolean {
    return playback.drm === undefined;
}

export function toVideoPlayer(target: InlinePlaybackPlayer): VideoPlayer {
    switch (target) {
        case InlinePlaybackPlayer.Html5:
            return VideoPlayer.Html5Player;
    }
}

export function toInlinePlaybackPlayer(
    player: VideoPlayer
): InlinePlaybackPlayer | null {
    switch (player) {
        case VideoPlayer.Html5Player:
            return InlinePlaybackPlayer.Html5;
        case VideoPlayer.MPV:
        case VideoPlayer.VLC:
            return null;
    }
}

/**
 * Managed MPV/VLC cannot render inside the web player viewport and the view
 * never launches them itself, so a mid-session saved-player switch to one
 * retains whatever engine is already mounted — the external choice applies
 * when the host starts the next playback. The renderable player (HTML5) is
 * applied directly.
 */
export function resolveRenderableWebPlayer(
    configured: VideoPlayer,
    previous?: { value: VideoPlayer }
): VideoPlayer {
    const external =
        configured === VideoPlayer.MPV || configured === VideoPlayer.VLC;
    return external && previous ? previous.value : configured;
}
