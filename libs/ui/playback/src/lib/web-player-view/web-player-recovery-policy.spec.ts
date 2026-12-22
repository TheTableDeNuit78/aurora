import {
    InlinePlaybackPlayer,
    PlaybackDiagnosticCode,
    PlaybackDiagnosticSource,
    classifyMpegTsPlaybackIssue,
    createMpegTsPlaybackEvidence,
    createPlaybackSourceMetadata,
    type PlaybackDiagnostic,
    type PlaybackRecommendationTarget,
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
    attemptedTargets?: ReadonlySet<PlaybackRecommendationTarget>;
    diagnostic?: PlaybackDiagnostic;
    externalStates?: ExternalRecoveryStates;
}) {
    return createWebPlayerRecommendations({
        diagnostic: options.diagnostic ?? DIAGNOSTIC,
        binding: { generation: 1, target: InlinePlaybackPlayer.Html5 },
        attemptedTargets: options.attemptedTargets ?? new Set(),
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

// C318 c: a stream cut mid-way is the one case still offering four choices
// (retry, another source, MPV, VLC), so the cap of three leaves VLC out.
function cutIssue(): PlaybackDiagnostic {
    return classifyMpegTsPlaybackIssue(
        createMpegTsPlaybackEvidence('NetworkError', 'UnrecoverableEarlyEof', {
            msg: 'Fetch stream meet Early-EOF',
        }),
        createPlaybackSourceMetadata({
            url: 'http://provider.example/live/user/pass/1001.ts',
            mimeType: 'video/mp2t',
            player: 'html5',
        })
    );
}

describe('createWebPlayerRecommendations external outcomes', () => {
    it('keeps an attempted failed external target and promotes its untried sibling', () => {
        const result = recommendations({
            attemptedTargets: new Set(['mpv']),
            externalStates: externalStates({
                mpv: {
                    attempts: 1,
                    sessionId: 'mpv-session',
                    status: 'error',
                },
            }),
        });

        expect(targets(result)).toEqual(['vlc', 'mpv', 'alternative-source']);
        expect(result.map((item) => item.priority)).toEqual([
            'primary',
            'secondary',
            'secondary',
        ]);
    });

    it('offers no inline player for a decode error while reranking only external siblings (C318 c)', () => {
        const result = recommendations({
            diagnostic: {
                ...DIAGNOSTIC,
                code: PlaybackDiagnosticCode.MediaDecodeError,
                source: PlaybackDiagnosticSource.Hls,
                container: 'm3u8',
                mimeType: 'application/vnd.apple.mpegurl',
            },
            attemptedTargets: new Set([InlinePlaybackPlayer.Html5, 'mpv']),
            externalStates: externalStates({
                mpv: { attempts: 1, sessionId: null, status: 'error' },
            }),
        });

        expect(targets(result)).toEqual(['vlc', 'mpv', 'alternative-source']);
        expect(targets(result)).not.toContain(InlinePlaybackPlayer.Html5);
    });

    it('keeps a failed external target and reveals its capped sibling', () => {
        const result = recommendations({
            diagnostic: cutIssue(),
            attemptedTargets: new Set(['mpv']),
            externalStates: externalStates({
                mpv: { attempts: 1, sessionId: null, status: 'error' },
            }),
        });

        expect(targets(result)).toEqual(['retry', 'vlc', 'mpv']);
        expect(result).toHaveLength(3);
    });

    it('retains a previously attempted target that the initial cap omitted', () => {
        const result = recommendations({
            diagnostic: cutIssue(),
            attemptedTargets: new Set(['vlc']),
            externalStates: externalStates({
                vlc: { attempts: 1, sessionId: null, status: 'error' },
            }),
        });

        expect(targets(result)).toEqual(['retry', 'mpv', 'vlc']);
        expect(result).toHaveLength(3);
    });

    it('offers another source first for a DRM error, then the untried external (C318 c)', () => {
        const result = recommendations({
            diagnostic: {
                ...DIAGNOSTIC,
                code: PlaybackDiagnosticCode.DrmOrEncryption,
                source: PlaybackDiagnosticSource.Hls,
                container: 'm3u8',
                mimeType: 'application/vnd.apple.mpegurl',
            },
            attemptedTargets: new Set(['mpv']),
            externalStates: externalStates({
                mpv: { attempts: 1, sessionId: null, status: 'error' },
            }),
        });

        expect(targets(result)).toEqual(['alternative-source', 'vlc', 'mpv']);
        expect(targets(result)).not.toContain(InlinePlaybackPlayer.Html5);
    });

    it('preserves policy order for equal attempt counts and stays capped at three', () => {
        const result = recommendations({
            attemptedTargets: new Set(['mpv', 'vlc']),
            externalStates: externalStates({
                mpv: { attempts: 2, sessionId: null, status: 'error' },
                vlc: { attempts: 2, sessionId: null, status: 'error' },
            }),
        });

        expect(targets(result)).toEqual(['mpv', 'vlc', 'alternative-source']);
        expect(result).toHaveLength(3);
    });

    it('does not mutate attempts or external state inputs', () => {
        const attemptedTargets = new Set<PlaybackRecommendationTarget>(['mpv']);
        const states = externalStates({
            mpv: { attempts: 1, sessionId: 'mpv-1', status: 'started' },
        });
        const attemptedBefore = [...attemptedTargets];
        const statesBefore = JSON.stringify(states);

        recommendations({ attemptedTargets, externalStates: states });

        expect([...attemptedTargets]).toEqual(attemptedBefore);
        expect(JSON.stringify(states)).toBe(statesBefore);
    });
});
