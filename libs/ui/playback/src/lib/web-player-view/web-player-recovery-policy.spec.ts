import { isSignal } from '@angular/core';
import {
    InlinePlaybackPlayer,
    PlaybackDiagnosticCode,
    PlaybackDiagnosticSource,
    type PlaybackDiagnostic,
} from '@iptvnator/playback/util';
import { getRecommendationLabelKey } from '../playback-diagnostic-panel/playback-recommendation-view.util';
import {
    type PlaybackBinding,
    PlaybackRecoverySession,
} from './playback-recovery-session';
import { createWebPlayerRecommendations } from './web-player-recovery-policy';

const RETRY = 'PLAYBACK_DIAGNOSTICS.ACTION_RETRY';
const ANOTHER_SOURCE = 'PORTALS.MULTI_SOURCE.TRY_ANOTHER_SOURCE';

const DIAGNOSTIC: PlaybackDiagnostic = {
    code: PlaybackDiagnosticCode.UnsupportedContainer,
    source: PlaybackDiagnosticSource.Native,
    sourceUrl: 'https://example.com/movie.mkv',
    container: 'matroska',
    mimeType: 'video/matroska',
    player: InlinePlaybackPlayer.Html5,
    audioCodecs: [],
    videoCodecs: [],
};

function recommendations(options: {
    diagnostic?: PlaybackDiagnostic | null;
    binding?: PlaybackBinding | null;
    playbackExternallyTransferable?: boolean;
    alternativeSourceCount?: number;
}) {
    return createWebPlayerRecommendations({
        diagnostic:
            options.diagnostic === undefined ? DIAGNOSTIC : options.diagnostic,
        binding:
            options.binding === undefined
                ? { generation: 1, target: InlinePlaybackPlayer.Html5 }
                : options.binding,
        playbackExternallyTransferable:
            options.playbackExternallyTransferable ?? true,
        isLive: false,
        alternativeSourceCount: options.alternativeSourceCount ?? 1,
    });
}

function labelsOf(
    result: ReturnType<typeof recommendations>
): readonly string[] {
    return result.map((item) => getRecommendationLabelKey(item));
}

const NETWORK_DIAGNOSTIC: PlaybackDiagnostic = {
    ...DIAGNOSTIC,
    code: PlaybackDiagnosticCode.NetworkError,
    source: PlaybackDiagnosticSource.Hls,
    sourceUrl: 'https://example.com/movie.m3u8',
    container: 'm3u8',
    mimeType: 'application/vnd.apple.mpegurl',
};

const DRM_DIAGNOSTIC: PlaybackDiagnostic = {
    ...DIAGNOSTIC,
    code: PlaybackDiagnosticCode.DrmOrEncryption,
    source: PlaybackDiagnosticSource.Shaka,
    sourceUrl: 'https://example.com/movie.mpd',
    container: 'mpd',
    mimeType: 'application/dash+xml',
};

function targets(
    result: ReturnType<typeof recommendations>
): readonly string[] {
    return result.map((item) =>
        item.action === 'player' ? item.target : item.action
    );
}

describe('createWebPlayerRecommendations — the card after a failure', () => {
    // 3R-LECTEURS-HTML5-SEUL-F5: the policy offers no MPV or VLC any more.
    it('offers another source then « Réessayer » for a decode error', () => {
        const result = recommendations({
            diagnostic: {
                ...DIAGNOSTIC,
                code: PlaybackDiagnosticCode.MediaDecodeError,
                source: PlaybackDiagnosticSource.Hls,
                container: 'm3u8',
                mimeType: 'application/vnd.apple.mpegurl',
            },
        });

        expect(targets(result)).toEqual(['alternative-source', 'retry']);
        expect(result.map((item) => item.priority)).toEqual([
            'primary',
            'secondary',
        ]);
    });

    // T-P18F-REPRISE: the card a film shows, with no MPV or VLC left to rank.
    it('offers « Réessayer » alone after a network error on a film with no other source', () => {
        const labels = labelsOf(
            recommendations({
                diagnostic: NETWORK_DIAGNOSTIC,
                alternativeSourceCount: 0,
            })
        );

        expect(labels).toEqual([RETRY]);
    });

    it('offers « Réessayer » then another source after a network cut on a film with one', () => {
        const labels = labelsOf(
            recommendations({ diagnostic: NETWORK_DIAGNOSTIC })
        );

        expect(labels).toEqual([RETRY, ANOTHER_SOURCE]);
    });

    it('offers another source alone, never « Réessayer », for DRM playback', () => {
        const labels = labelsOf(
            recommendations({
                diagnostic: DRM_DIAGNOSTIC,
                playbackExternallyTransferable: false,
            })
        );

        expect(labels).not.toContain(RETRY);
        expect(labels).toEqual([ANOTHER_SOURCE]);
    });

    it('offers nothing without a diagnostic or a playback binding', () => {
        expect(recommendations({ binding: null })).toEqual([]);
        expect(recommendations({ diagnostic: null })).toEqual([]);
    });

    it('offers the same card after 3 errors and 3 « Réessayer », keeping no attempt list', () => {
        const session = new PlaybackRecoverySession();
        session.syncSession('film');
        let binding = session.beginPlayback(InlinePlaybackPlayer.Html5);
        const rounds: ReturnType<typeof recommendations>[] = [];
        for (let failure = 0; failure < 3; failure++) {
            expect(session.recordFailure(binding)).toBe(true);
            rounds.push(
                recommendations({
                    diagnostic: NETWORK_DIAGNOSTIC,
                    binding: session.activeBinding(),
                })
            );
            expect(session.beginRetry()).toBe(true);
            binding = session.beginPlayback(InlinePlaybackPlayer.Html5);
        }
        const [recommandations1, , recommandations3] = rounds;

        expect(labelsOf(recommandations1)).toEqual([RETRY, ANOTHER_SOURCE]);
        expect(recommandations3).toEqual(recommandations1);
        // Nothing the session keeps grows with each try: no set, no list.
        const kept = Object.values(session)
            .filter(isSignal)
            .map((state) => state());
        expect(
            kept.some(
                (value) =>
                    value instanceof Set ||
                    value instanceof Map ||
                    Array.isArray(value)
            )
        ).toBe(false);
    });
});
