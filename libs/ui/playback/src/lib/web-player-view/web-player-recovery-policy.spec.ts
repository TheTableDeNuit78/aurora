import {
    InlinePlaybackPlayer,
    PlaybackDiagnosticCode,
    PlaybackDiagnosticSource,
    type PlaybackDiagnostic,
} from '@iptvnator/playback/util';
import type { ExternalRecoveryStates } from './external-playback-recovery';
import { createWebPlayerRecommendations } from './web-player-recovery-policy';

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

function externalStates(
    overrides: Partial<ExternalRecoveryStates> = {}
): ExternalRecoveryStates {
    return {
        mpv: { attempts: 0, sessionId: null, status: 'idle' },
        vlc: { attempts: 0, sessionId: null, status: 'idle' },
        ...overrides,
    };
}

function recommendations(options: {
    diagnostic?: PlaybackDiagnostic;
    externalStates?: ExternalRecoveryStates;
}) {
    return createWebPlayerRecommendations({
        diagnostic: options.diagnostic ?? DIAGNOSTIC,
        binding: { generation: 1, target: InlinePlaybackPlayer.Html5 },
        externalStates: options.externalStates ?? externalStates(),
        managedExternalPlayersAvailable: true,
        playbackExternallyTransferable: true,
        isLive: false,
        alternativeSourceCount: 1,
    });
}

function targets(
    result: ReturnType<typeof recommendations>
): readonly string[] {
    return result.map((item) =>
        item.action === 'player' ? item.target : item.action
    );
}

describe('createWebPlayerRecommendations external outcomes', () => {
    // 3R-LECTEURS-HTML5-SEUL-F5: the policy offers no MPV or VLC any more, so
    // an external attempt left in the state brings neither back.
    it('offers another source then « Réessayer » for a decode error, external attempts in the state', () => {
        const result = recommendations({
            diagnostic: {
                ...DIAGNOSTIC,
                code: PlaybackDiagnosticCode.MediaDecodeError,
                source: PlaybackDiagnosticSource.Hls,
                container: 'm3u8',
                mimeType: 'application/vnd.apple.mpegurl',
            },
            externalStates: externalStates({
                mpv: { attempts: 1, sessionId: 'mpv-session', status: 'error' },
                vlc: { attempts: 2, sessionId: null, status: 'error' },
            }),
        });

        expect(targets(result)).toEqual(['alternative-source', 'retry']);
        expect(result.map((item) => item.priority)).toEqual([
            'primary',
            'secondary',
        ]);
    });

    it('does not mutate the external state input', () => {
        const states = externalStates({
            mpv: { attempts: 1, sessionId: 'mpv-1', status: 'started' },
        });
        const statesBefore = JSON.stringify(states);

        recommendations({ externalStates: states });

        expect(JSON.stringify(states)).toBe(statesBefore);
    });
});
