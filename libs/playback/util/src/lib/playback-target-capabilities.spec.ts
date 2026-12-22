import {
    InlinePlaybackPlayer,
    PlaybackDiagnosticCode,
    PlaybackDiagnosticSource,
    type PlaybackDiagnostic,
} from './diagnostics/playback-diagnostics.model';
import {
    PlaybackEngineFamily,
    PlaybackSourceKind,
} from './playback-recommendation.model';
import {
    createPlaybackTargetCapabilities,
    getInlinePlaybackEngineFamily,
    resolvePlaybackSourceKind,
} from './playback-target-capabilities';

function diagnostic(
    overrides: Partial<PlaybackDiagnostic>
): PlaybackDiagnostic {
    return {
        code: PlaybackDiagnosticCode.UnknownPlaybackError,
        source: PlaybackDiagnosticSource.Source,
        sourceUrl: 'https://example.com/stream',
        container: '',
        audioCodecs: [],
        videoCodecs: [],
        ...overrides,
    };
}

describe('playback target capabilities', () => {
    // C318 c: the HTML5 player, the one inline target, plays each kind with
    // its engine.
    it.each([
        [PlaybackSourceKind.Hls, PlaybackEngineFamily.HlsJs],
        [PlaybackSourceKind.MpegTs, PlaybackEngineFamily.MpegTsJs],
        [PlaybackSourceKind.Dash, PlaybackEngineFamily.Shaka],
        [PlaybackSourceKind.Native, PlaybackEngineFamily.NativeMedia],
        [PlaybackSourceKind.Unknown, null],
    ] as const)('maps %s to %s', (sourceKind, expectedFamily) => {
        expect(getInlinePlaybackEngineFamily(sourceKind)).toBe(expectedFamily);
    });

    it.each([
        [PlaybackDiagnosticSource.Hls, {}, PlaybackSourceKind.Hls],
        [
            PlaybackDiagnosticSource.Source,
            { container: 'm3u8' },
            PlaybackSourceKind.Hls,
        ],
        [
            PlaybackDiagnosticSource.Source,
            { container: 'm3u' },
            PlaybackSourceKind.Hls,
        ],
        [
            PlaybackDiagnosticSource.Source,
            {
                mimeType: '  Application/Vnd.Apple.MPEGURL; charset=UTF-8  ',
            },
            PlaybackSourceKind.Hls,
        ],
        [
            PlaybackDiagnosticSource.Source,
            { mimeType: 'application/x-mpegurl' },
            PlaybackSourceKind.Hls,
        ],
        [
            PlaybackDiagnosticSource.Source,
            { mimeType: 'audio/x-mpegurl' },
            PlaybackSourceKind.Hls,
        ],
        [PlaybackDiagnosticSource.Shaka, {}, PlaybackSourceKind.Dash],
        [
            PlaybackDiagnosticSource.Source,
            { container: 'mpd' },
            PlaybackSourceKind.Dash,
        ],
        [
            PlaybackDiagnosticSource.Source,
            { mimeType: ' Application/Dash+XML; profile=live ' },
            PlaybackSourceKind.Dash,
        ],
        [PlaybackDiagnosticSource.MpegTs, {}, PlaybackSourceKind.MpegTs],
        [PlaybackDiagnosticSource.Native, {}, PlaybackSourceKind.Native],
    ] as const)(
        'resolves %s diagnostics with %o as %s',
        (source, metadata, expectedKind) => {
            expect(
                resolvePlaybackSourceKind(diagnostic({ source, ...metadata }))
            ).toBe(expectedKind);
        }
    );

    it.each([
        diagnostic({ source: PlaybackDiagnosticSource.Source }),
        diagnostic({
            source: PlaybackDiagnosticSource.Source,
            container: 'mp4',
            mimeType: 'video/mp4',
        }),
        diagnostic({
            source: PlaybackDiagnosticSource.Source,
            container: 'mpd',
            mimeType: 'application/vnd.apple.mpegurl',
        }),
        diagnostic({
            source: PlaybackDiagnosticSource.Source,
            container: 'm3u8',
            mimeType: 'application/dash+xml',
        }),
        diagnostic({
            source: PlaybackDiagnosticSource.Source,
            mimeType: 'application/not-mpegurl',
        }),
    ])('keeps insufficient or contradictory evidence unknown', (issue) => {
        expect(resolvePlaybackSourceKind(issue)).toBe(
            PlaybackSourceKind.Unknown
        );
    });

    it.each([
        [
            PlaybackDiagnosticSource.Hls,
            { container: 'mpd', mimeType: 'application/dash+xml' },
            PlaybackSourceKind.Hls,
        ],
        [
            PlaybackDiagnosticSource.MpegTs,
            { container: 'mpd', mimeType: 'application/dash+xml' },
            PlaybackSourceKind.MpegTs,
        ],
        [
            PlaybackDiagnosticSource.Shaka,
            {
                container: 'm3u8',
                mimeType: 'application/vnd.apple.mpegurl',
            },
            PlaybackSourceKind.Dash,
        ],
        [
            PlaybackDiagnosticSource.Native,
            {
                container: 'm3u8',
                mimeType: 'application/vnd.apple.mpegurl',
            },
            PlaybackSourceKind.Native,
        ],
    ] as const)(
        'treats engine-specific %s source evidence as authoritative',
        (source, metadata, expectedKind) => {
            expect(
                resolvePlaybackSourceKind(diagnostic({ source, ...metadata }))
            ).toBe(expectedKind);
        }
    );

    // 3R-LECTEURS-HTML5-SEUL-F5 (U1): the HTML5 player is the one target —
    // MPV and VLC are no longer listed, not even as unavailable, and the
    // option that set their availability left with them.
    it('lists the HTML5 player alone', () => {
        expect(
            createPlaybackTargetCapabilities({
                sourceKind: PlaybackSourceKind.Hls,
            })
        ).toEqual([
            {
                kind: 'inline',
                target: InlinePlaybackPlayer.Html5,
                available: true,
                engineFamily: PlaybackEngineFamily.HlsJs,
            },
        ]);
    });

    it('offers the HTML5 player for DASH', () => {
        expect(
            createPlaybackTargetCapabilities({
                sourceKind: PlaybackSourceKind.Dash,
            })
        ).toEqual([
            {
                kind: 'inline',
                target: InlinePlaybackPlayer.Html5,
                available: true,
                engineFamily: PlaybackEngineFamily.Shaka,
            },
        ]);
    });

    it('fails closed for unknown inline source capabilities', () => {
        expect(
            createPlaybackTargetCapabilities({
                sourceKind: PlaybackSourceKind.Unknown,
            })
        ).toEqual([
            {
                kind: 'inline',
                target: InlinePlaybackPlayer.Html5,
                available: false,
                engineFamily: null,
            },
        ]);
    });

    it.each(Object.values(PlaybackSourceKind))(
        'never lists MPV, VLC or an outside player for %s',
        (sourceKind) => {
            const capabilities = createPlaybackTargetCapabilities({
                sourceKind,
            });

            expect(capabilities.map((c) => [c.kind, c.target])).toEqual([
                ['inline', InlinePlaybackPlayer.Html5],
            ]);
        }
    );
});
