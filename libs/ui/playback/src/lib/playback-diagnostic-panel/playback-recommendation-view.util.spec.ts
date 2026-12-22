import {
    PlaybackRecommendationReason,
    type PlaybackRecommendation,
    type PlaybackRecommendationPriority,
    type PlaybackRecommendationTarget,
} from '@iptvnator/playback/util';
import {
    getRecommendationIcon,
    getRecommendationKey,
    getRecommendationLabelKey,
    getRecommendationParams,
    getRecommendationReasonKey,
    getRecommendationTestId,
    isTemporaryBuiltInRecommendation,
} from './playback-recommendation-view.util';

function player(
    target: PlaybackRecommendationTarget,
    priority: PlaybackRecommendationPriority = 'secondary'
): PlaybackRecommendation {
    return {
        action: 'player',
        target,
        reason: PlaybackRecommendationReason.DifferentEngineFamily,
        priority,
    };
}

function retry(): PlaybackRecommendation {
    return {
        action: 'retry',
        reason: PlaybackRecommendationReason.RetryTransientFailure,
        priority: 'primary',
    };
}

function alternative(): PlaybackRecommendation {
    return {
        action: 'alternative-source',
        reason: PlaybackRecommendationReason.AlternativeSourceAvailable,
        priority: 'secondary',
    };
}

describe('playback recommendation view mappings', () => {
    // 3R-LECTEURS-HTML5-SEUL-F5 (U1): MPV and VLC are no targets any more —
    // their test ids, labels, names, icon and reasons left with them.
    it.each([['html5', 'playback-recommendation-html5']] as const)(
        'maps %s to its stable test id',
        (target, testId) => {
            expect(getRecommendationTestId(player(target))).toBe(testId);
        }
    );

    it('keeps stable retry and alternative-source test ids', () => {
        expect(getRecommendationTestId(retry())).toBe('playback-retry');
        expect(getRecommendationTestId(alternative())).toBe(
            'playback-alternative-sources'
        );
    });

    it.each([['html5', 'HTML5']] as const)(
        'maps built-in target %s to translated player copy',
        (target, name) => {
            const recommendation = player(target);

            expect(getRecommendationLabelKey(recommendation)).toBe(
                'PLAYBACK_DIAGNOSTICS.ACTION_TRY_PLAYER'
            );
            expect(getRecommendationParams(recommendation)).toEqual({
                player: name,
            });
            expect(getRecommendationIcon(recommendation)).toBe('play_circle');
            expect(isTemporaryBuiltInRecommendation(recommendation)).toBe(true);
        }
    );

    it('has no MPV or VLC copy any more, not even for a stray target', () => {
        // A target from before U1 (an old saved state, a stray caller) gets
        // none of the old MPV/VLC copy: no « Ouvrir dans MPV/VLC » label, no
        // « open in new » icon, no player name.
        for (const old of ['mpv', 'vlc']) {
            const recommendation = player(
                old as unknown as PlaybackRecommendationTarget
            );

            expect(getRecommendationLabelKey(recommendation)).toBeUndefined();
            expect(getRecommendationParams(recommendation)).toEqual({
                player: undefined,
            });
            expect(getRecommendationIcon(recommendation)).toBe('play_circle');
            expect(getRecommendationTestId(recommendation)).toBeUndefined();
        }
    });

    it('maps non-player actions exhaustively', () => {
        expect(getRecommendationLabelKey(retry())).toBe(
            'PLAYBACK_DIAGNOSTICS.ACTION_RETRY'
        );
        expect(getRecommendationParams(retry())).toEqual({});
        expect(getRecommendationIcon(retry())).toBe('refresh');
        expect(getRecommendationKey(retry())).toBe('retry');
        expect(isTemporaryBuiltInRecommendation(retry())).toBe(false);

        expect(getRecommendationLabelKey(alternative())).toBe(
            'PORTALS.MULTI_SOURCE.TRY_ANOTHER_SOURCE'
        );
        expect(getRecommendationParams(alternative())).toEqual({});
        expect(getRecommendationIcon(alternative())).toBe('swap_horiz');
        expect(getRecommendationKey(alternative())).toBe('alternative-source');
        expect(isTemporaryBuiltInRecommendation(alternative())).toBe(false);
    });

    it.each([
        [
            PlaybackRecommendationReason.RetryTransientFailure,
            'PLAYBACK_DIAGNOSTICS.REASON_RETRY_TRANSIENT_FAILURE',
        ],
        [
            PlaybackRecommendationReason.RetryUnknownFailure,
            'PLAYBACK_DIAGNOSTICS.REASON_RETRY_UNKNOWN_FAILURE',
        ],
        [
            PlaybackRecommendationReason.AlternativeSourceAvailable,
            'PLAYBACK_DIAGNOSTICS.REASON_ALTERNATIVE_SOURCE_AVAILABLE',
        ],
        [
            PlaybackRecommendationReason.DifferentEngineFamily,
            'PLAYBACK_DIAGNOSTICS.REASON_DIFFERENT_ENGINE_FAMILY',
        ],
        [
            PlaybackRecommendationReason.CompatibleDrmPath,
            'PLAYBACK_DIAGNOSTICS.REASON_COMPATIBLE_DRM_PATH',
        ],
    ] as const)('maps reason %s to its translation key', (reason, key) => {
        expect(getRecommendationReasonKey(reason)).toBe(key);
    });

    it('maps every reason left, and none of the three « external » ones', () => {
        // U1: the reasons are exactly the five mapped above — the MPV/VLC
        // ones (codec or container, browser access, own connection) left.
        expect(Object.values(PlaybackRecommendationReason).sort()).toEqual(
            [
                'alternative-source-available',
                'compatible-drm-path',
                'different-engine-family',
                'retry-transient-failure',
                'retry-unknown-failure',
            ].sort()
        );
        for (const old of [
            'external-codec-or-container-support',
            'external-browser-access',
            'external-own-connection',
        ]) {
            expect(
                getRecommendationReasonKey(
                    old as unknown as PlaybackRecommendationReason
                )
            ).toBeUndefined();
        }
    });

    it('keeps player recommendation keys stable and target-specific', () => {
        expect(getRecommendationKey(player('html5'))).toBe('player-html5');
    });
});
