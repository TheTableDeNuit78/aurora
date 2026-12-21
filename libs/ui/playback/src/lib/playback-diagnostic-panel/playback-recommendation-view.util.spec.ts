import {
    PlaybackRecommendationReason,
    type PlaybackRecommendation,
} from '@iptvnator/playback/util';
import * as view from './playback-recommendation-view.util';

const {
    getRecommendationIcon,
    getRecommendationLabelKey,
    getRecommendationReasonKey,
    getRecommendationTestId,
} = view;

const RETRY: PlaybackRecommendation = {
    action: 'retry',
    reason: PlaybackRecommendationReason.RetryTransientFailure,
    priority: 'primary',
};
const ALTERNATIVE: PlaybackRecommendation = {
    action: 'alternative-source',
    reason: PlaybackRecommendationReason.AlternativeSourceAvailable,
    priority: 'secondary',
};

describe('playback recommendation view mappings', () => {
    it('keeps stable test ids, labels and icons for the two offers', () => {
        expect(getRecommendationTestId(RETRY)).toBe('playback-retry');
        expect(getRecommendationLabelKey(RETRY)).toBe(
            'PLAYBACK_DIAGNOSTICS.ACTION_RETRY'
        );
        expect(getRecommendationIcon(RETRY)).toBe('refresh');

        expect(getRecommendationTestId(ALTERNATIVE)).toBe(
            'playback-alternative-sources'
        );
        expect(getRecommendationLabelKey(ALTERNATIVE)).toBe(
            'PORTALS.MULTI_SOURCE.TRY_ANOTHER_SOURCE'
        );
        expect(getRecommendationIcon(ALTERNATIVE)).toBe('swap_horiz');
    });

    // 3R-LECTEUR-UNIQUE-MACHINERIE-MORTE-F4: HTML5 is the one player, so an
    // offer of another one — « player », from a stray caller — has no test
    // id, no label and no icon, and nothing here names a player any more.
    it('has no words for another player, not even for a stray offer', () => {
        for (const target of ['html5', 'mpv', 'vlc']) {
            const stray = {
                action: 'player',
                target,
                priority: 'primary',
            } as unknown as PlaybackRecommendation;

            expect(getRecommendationTestId(stray)).toBeUndefined();
            expect(getRecommendationLabelKey(stray)).toBeUndefined();
            expect(getRecommendationIcon(stray)).toBeUndefined();
        }
        expect(Object.keys(view).sort()).toEqual([
            'getRecommendationIcon',
            'getRecommendationLabelKey',
            'getRecommendationReasonKey',
            'getRecommendationTestId',
        ]);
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
    ] as const)('maps reason %s to its translation key', (reason, key) => {
        expect(getRecommendationReasonKey(reason)).toBe(key);
    });

    it('maps every reason left, and none that named another player', () => {
        expect(Object.values(PlaybackRecommendationReason).sort()).toEqual([
            'alternative-source-available',
            'retry-transient-failure',
            'retry-unknown-failure',
        ]);
        for (const old of [
            'different-engine-family',
            'compatible-drm-path',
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
});
