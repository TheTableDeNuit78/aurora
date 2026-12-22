import { createMpegTsPlaybackEvidence } from './diagnostics/mpegts-playback-evidence.util';
import {
    InlinePlaybackPlayer,
    PlaybackDiagnosticCode,
    type PlaybackDiagnostic,
} from './diagnostics/playback-diagnostics.model';
import { classifyMpegTsPlaybackIssue } from './diagnostics/playback-diagnostics.util';
import { createPlaybackSourceMetadata } from './diagnostics/playback-media-source.util';
import {
    PlaybackRecommendationReason,
    PlaybackSourceKind,
    type PlaybackRecommendation,
    type PlaybackRecommendationContext,
    type PlaybackTargetCapability,
} from './playback-recommendation.model';
import { recommendPlaybackRecovery } from './playback-recommendation-policy';
import { createPlaybackTargetCapabilities } from './playback-target-capabilities';

/**
 * 9b (crossed by idea 37's e2e, 22 Nov 2026 at 20:49): a stream cut mid-way
 * — the network gone, or the provider closing it — is, for mpegts.js, a
 * NetworkError + UnrecoverableEarlyEof. It used to be told « the browser
 * player could not decode this stream », with MPV and VLC alone, and the
 * network coming back restarted nothing. It is a network failure no server
 * answered: « Réessayer » first, then another source — never MPV or VLC
 * (3R-LECTEURS-HTML5-SEUL-F5: the HTML5 player alone stays).
 */
describe('recommendPlaybackRecovery: a stream cut mid-way (9b)', () => {
    it('classifies the cut as a network failure no server answered', () => {
        const issue = cutIssue();

        expect(issue.code).toBe(PlaybackDiagnosticCode.NetworkError);
        expect(issue.httpStatus).toBeUndefined();
        expect(issue.mpegTs?.httpStatus).toBeUndefined();
        expect(issue.mpegTs?.failure).toBe('truncated-stream');
    });

    it('offers « Réessayer » first, then another source, never MPV or VLC', () => {
        const summary = (recoveryContext: PlaybackRecommendationContext) =>
            recommendPlaybackRecovery(recoveryContext).map((r) =>
                r.action === 'player' ? r.target : r.action
            );
        // Once « MPV and VLC available, a transferable source »: since U1 the
        // context cannot name them any more.
        const truncated = context();

        expect(summary(truncated)).toEqual(['retry', 'alternative-source']);
        expect(recommendPlaybackRecovery(truncated)).toEqual([
            retry(),
            alternative(),
        ]);
    });

    it('offers « Réessayer » alone when no other source exists', () => {
        expect(
            recommendPlaybackRecovery(context({ alternativeSourceCount: 0 }))
        ).toEqual([retry()]);
    });

    // U1 (3R-LECTEURS-HTML5-SEUL-F5): « no managed external player » and « a
    // stream that cannot leave the app » left with the two fields they set —
    // both were the case above again.

    // A cut stream is a NetworkError, not player evidence: an untrusted
    // matrix leaves its Retry transient, never RetryUnknownFailure.
    it('keeps the transient « Réessayer » with an untrusted capability matrix', () => {
        expect(
            recommendPlaybackRecovery(context({ targetCapabilities: [] }))
        ).toEqual([retry(), alternative()]);
    });

    it('leaves any other network failure as it was', () => {
        const plain: PlaybackDiagnostic = {
            ...cutIssue(),
            code: PlaybackDiagnosticCode.NetworkError,
            mpegTs: undefined,
        };

        expect(
            recommendPlaybackRecovery(context({ diagnostic: plain }))
        ).toEqual([retry(), alternative()]);
    });
});

interface ContextOptions {
    readonly diagnostic?: PlaybackDiagnostic;
    readonly targetCapabilities?: readonly PlaybackTargetCapability[];
    readonly alternativeSourceCount?: number;
}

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

function context(options: ContextOptions = {}): PlaybackRecommendationContext {
    return {
        diagnostic: options.diagnostic ?? cutIssue(),
        activeTarget: InlinePlaybackPlayer.Html5,
        targetCapabilities:
            options.targetCapabilities ??
            createPlaybackTargetCapabilities({
                sourceKind: PlaybackSourceKind.MpegTs,
            }),
        source: { kind: PlaybackSourceKind.MpegTs, isLive: true },
        alternativeSourceCount: options.alternativeSourceCount ?? 1,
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
