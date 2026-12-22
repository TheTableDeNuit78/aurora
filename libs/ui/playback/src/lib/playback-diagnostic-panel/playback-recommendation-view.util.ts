import {
    type PlaybackRecommendation,
    type PlaybackRecommendationReason,
    type PlaybackRecommendationTarget,
} from '@iptvnator/playback/util';

// 3R-LECTEURS-HTML5-SEUL-F5 (U1): the HTML5 player is the one target, so no
// offer names MPV or VLC — their test ids, labels, names, « open in new »
// icon and three « external » reasons left with them.

export function getRecommendationKey(
    recommendation: PlaybackRecommendation
): string {
    return recommendation.action === 'player'
        ? `player-${recommendation.target}`
        : recommendation.action;
}

export function getRecommendationTestId(
    recommendation: PlaybackRecommendation
): string {
    switch (recommendation.action) {
        case 'retry':
            return 'playback-retry';
        case 'alternative-source':
            return 'playback-alternative-sources';
        case 'player':
            return getPlayerTestId(recommendation.target);
    }
}

export function getRecommendationLabelKey(
    recommendation: PlaybackRecommendation
): string {
    switch (recommendation.action) {
        case 'retry':
            return 'PLAYBACK_DIAGNOSTICS.ACTION_RETRY';
        case 'alternative-source':
            return 'PORTALS.MULTI_SOURCE.TRY_ANOTHER_SOURCE';
        case 'player':
            return getPlayerLabelKey(recommendation.target);
    }
}

export function getRecommendationParams(
    recommendation: PlaybackRecommendation
): Readonly<Record<string, string>> {
    return recommendation.action === 'player'
        ? { player: getPlayerName(recommendation.target) }
        : {};
}

export function getRecommendationIcon(
    recommendation: PlaybackRecommendation
): string {
    switch (recommendation.action) {
        case 'retry':
            return 'refresh';
        case 'alternative-source':
            return 'swap_horiz';
        case 'player':
            return 'play_circle';
    }
}

export function getRecommendationReasonKey(
    reason: PlaybackRecommendationReason
): string {
    switch (reason) {
        case 'retry-transient-failure':
            return 'PLAYBACK_DIAGNOSTICS.REASON_RETRY_TRANSIENT_FAILURE';
        case 'retry-unknown-failure':
            return 'PLAYBACK_DIAGNOSTICS.REASON_RETRY_UNKNOWN_FAILURE';
        case 'alternative-source-available':
            return 'PLAYBACK_DIAGNOSTICS.REASON_ALTERNATIVE_SOURCE_AVAILABLE';
        case 'different-engine-family':
            return 'PLAYBACK_DIAGNOSTICS.REASON_DIFFERENT_ENGINE_FAMILY';
        case 'compatible-drm-path':
            return 'PLAYBACK_DIAGNOSTICS.REASON_COMPATIBLE_DRM_PATH';
    }
}

/** A player offer is the built-in HTML5 one: every target is (U1). */
export function isTemporaryBuiltInRecommendation(
    recommendation: PlaybackRecommendation
): boolean {
    return recommendation.action === 'player';
}

function getPlayerTestId(target: PlaybackRecommendationTarget): string {
    switch (target) {
        case 'html5':
            return 'playback-recommendation-html5';
    }
}

function getPlayerLabelKey(target: PlaybackRecommendationTarget): string {
    switch (target) {
        case 'html5':
            return 'PLAYBACK_DIAGNOSTICS.ACTION_TRY_PLAYER';
    }
}

function getPlayerName(target: PlaybackRecommendationTarget): string {
    switch (target) {
        case 'html5':
            return 'HTML5';
    }
}
