import type {
    PlaybackRecommendation,
    PlaybackRecommendationReason,
} from '@iptvnator/playback/util';

// 3R-LECTEURS-HTML5-SEUL-F5 (U1): the HTML5 player is the one player, so a
// card offers to try again or another source, never another player.

export function getRecommendationTestId(
    recommendation: PlaybackRecommendation
): string {
    switch (recommendation.action) {
        case 'retry':
            return 'playback-retry';
        case 'alternative-source':
            return 'playback-alternative-sources';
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
    }
}

export function getRecommendationIcon(
    recommendation: PlaybackRecommendation
): string {
    switch (recommendation.action) {
        case 'retry':
            return 'refresh';
        case 'alternative-source':
            return 'swap_horiz';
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
    }
}
