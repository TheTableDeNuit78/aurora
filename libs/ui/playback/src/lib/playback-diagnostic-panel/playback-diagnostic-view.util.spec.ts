import {
    PlaybackDiagnosticCode,
    PlaybackDiagnosticSource,
    type PlaybackDiagnostic,
} from '@iptvnator/playback/util';
import {
    getDiagnosticCodecHint,
    getDiagnosticDescriptionKey,
    getDiagnosticDetails,
    getDiagnosticMeta,
    getDiagnosticTitleKey,
} from './playback-diagnostic-view.util';

describe('playback diagnostic view formatters', () => {
    it('shows separate source DRM and failure-stage facts', () => {
        const details = getDiagnosticDetails({
            code: PlaybackDiagnosticCode.NetworkError,
            source: PlaybackDiagnosticSource.Shaka,
            sourceUrl: 'https://example.test/live.mpd',
            container: 'mpd',
            audioCodecs: [],
            videoCodecs: [],
            drmSystems: ['widevine', 'playready'],
            shaka: {
                severity: 'critical',
                category: 'network',
                engineCode: 1001,
                disposition: 'terminal',
                stage: 'segment',
                failure: 'network',
                httpStatus: 403,
            },
        });
        expect(details).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    labelKey: 'PLAYBACK_DIAGNOSTICS.DETAIL_STAGE',
                    value: 'segment',
                }),
                {
                    labelKey: 'PLAYBACK_DIAGNOSTICS.DETAIL_DRM_SYSTEMS',
                    value: 'Widevine, PlayReady',
                },
            ])
        );
    });

    const issue: PlaybackDiagnostic = {
        code: PlaybackDiagnosticCode.UnsupportedCodec,
        source: PlaybackDiagnosticSource.Native,
        sourceUrl: 'https://example.com/movie.mkv',
        container: 'matroska',
        mimeType: 'video/matroska',
        player: 'html5',
        audioCodecs: ['ac-3'],
        videoCodecs: ['hvc1.1.6.L93.B0'],
    };

    it('preserves existing title, metadata, codec and detail formatting', () => {
        expect(getDiagnosticTitleKey(issue)).toBe(
            'PLAYBACK_DIAGNOSTICS.UNSUPPORTED_CODEC.TITLE'
        );
        expect(getDiagnosticMeta(issue)).toBe('hvc1.1.6.L93.B0, ac-3');
        expect(getDiagnosticCodecHint(issue)).toBe('HEVC, AC-3');
        expect(getDiagnosticDetails(issue)).toEqual(
            expect.arrayContaining([
                {
                    labelKey: 'PLAYBACK_DIAGNOSTICS.DETAIL_PLAYER',
                    value: 'HTML5',
                },
                {
                    labelKey: 'PLAYBACK_DIAGNOSTICS.DETAIL_SOURCE',
                    value: 'Native media element',
                    valueKey: 'PLAYBACK_DIAGNOSTICS.ORIGIN_NATIVE',
                },
            ])
        );
    });

    // 3R-DETAILS-TECHNIQUES-ANGLAIS-F4 (« Origine : Native media element »
    // in English in his technical details): the two English phrases are
    // shown in the app's language; an engine's own name stays as it is.
    it.each([
        [
            PlaybackDiagnosticSource.Native,
            'Native media element',
            'PLAYBACK_DIAGNOSTICS.ORIGIN_NATIVE',
        ],
        [
            PlaybackDiagnosticSource.Source,
            'Stream metadata',
            'PLAYBACK_DIAGNOSTICS.ORIGIN_STREAM_INFO',
        ],
    ])(
        'shows the %s origin in the app language, its raw value kept',
        (source, value, valueKey) => {
            const origin = getDiagnosticDetails({ ...issue, source }).find(
                ({ labelKey }) =>
                    labelKey === 'PLAYBACK_DIAGNOSTICS.DETAIL_SOURCE'
            );

            expect(origin).toEqual({
                labelKey: 'PLAYBACK_DIAGNOSTICS.DETAIL_SOURCE',
                value,
                valueKey,
            });
        }
    );

    it.each([
        [PlaybackDiagnosticSource.Hls, 'HLS.js'],
        [PlaybackDiagnosticSource.MpegTs, 'mpegts.js'],
        [PlaybackDiagnosticSource.Shaka, 'Shaka Player'],
    ])('keeps the engine name of a %s origin as it is', (source, value) => {
        const origin = getDiagnosticDetails({ ...issue, source }).find(
            ({ labelKey }) => labelKey === 'PLAYBACK_DIAGNOSTICS.DETAIL_SOURCE'
        );

        expect(origin).toEqual({
            labelKey: 'PLAYBACK_DIAGNOSTICS.DETAIL_SOURCE',
            value,
        });
        expect(origin).not.toHaveProperty('valueKey');
    });

    describe.each([
        {
            diagnostic: 'browser access',
            code: PlaybackDiagnosticCode.BrowserAccessError,
            desktopKey: 'PLAYBACK_DIAGNOSTICS.BROWSER_ACCESS_ERROR.DESCRIPTION',
            pwaKey: 'PLAYBACK_DIAGNOSTICS.BROWSER_ACCESS_ERROR.PWA_DESCRIPTION',
        },
        {
            diagnostic: 'unsupported codec',
            code: PlaybackDiagnosticCode.UnsupportedCodec,
            desktopKey: 'PLAYBACK_DIAGNOSTICS.UNSUPPORTED_CODEC.DESCRIPTION',
            pwaKey: 'PLAYBACK_DIAGNOSTICS.UNSUPPORTED_CODEC.DESCRIPTION',
        },
        {
            diagnostic: 'unsupported container',
            code: PlaybackDiagnosticCode.UnsupportedContainer,
            desktopKey:
                'PLAYBACK_DIAGNOSTICS.UNSUPPORTED_CONTAINER.DESCRIPTION',
            pwaKey: 'PLAYBACK_DIAGNOSTICS.UNSUPPORTED_CONTAINER.DESCRIPTION',
        },
        {
            diagnostic: 'media decode',
            code: PlaybackDiagnosticCode.MediaDecodeError,
            desktopKey: 'PLAYBACK_DIAGNOSTICS.MEDIA_DECODE_ERROR.DESCRIPTION',
            pwaKey: 'PLAYBACK_DIAGNOSTICS.MEDIA_DECODE_ERROR.DESCRIPTION',
        },
    ])('$diagnostic description', ({ code, desktopKey, pwaKey }) => {
        const diagnosticIssue: PlaybackDiagnostic = { ...issue, code };

        it.each([
            {
                runtime: 'desktop',
                isDesktop: true,
                expected: desktopKey,
            },
            {
                runtime: 'PWA',
                isDesktop: false,
                expected: pwaKey,
            },
        ])(
            'preserves transferable $runtime copy',
            ({ isDesktop, expected }) => {
                expect(
                    getDiagnosticDescriptionKey(
                        diagnosticIssue,
                        isDesktop,
                        true
                    )
                ).toBe(expected);
            }
        );

        it.each([
            ['desktop', true],
            ['PWA', false],
        ])(
            'uses neutral protected copy in the %s runtime',
            (_runtime, isDesktop) => {
                expect(
                    getDiagnosticDescriptionKey(
                        diagnosticIssue,
                        isDesktop,
                        false
                    )
                ).toBe('PLAYBACK_DIAGNOSTICS.UNTRANSFERABLE_DESCRIPTION');
            }
        );
    });

    it.each([
        [
            'network',
            PlaybackDiagnosticCode.NetworkError,
            'PLAYBACK_DIAGNOSTICS.NETWORK_ERROR.DESCRIPTION',
        ],
        [
            'unknown',
            PlaybackDiagnosticCode.UnknownPlaybackError,
            'PLAYBACK_DIAGNOSTICS.UNKNOWN_PLAYBACK_ERROR.DESCRIPTION',
        ],
        [
            'DRM or encryption',
            PlaybackDiagnosticCode.DrmOrEncryption,
            'PLAYBACK_DIAGNOSTICS.DRM_OR_ENCRYPTION.DESCRIPTION',
        ],
    ])(
        'preserves neutral %s copy for protected playback',
        (_label, code, expected) => {
            expect(
                getDiagnosticDescriptionKey({ ...issue, code }, true, false)
            ).toBe(expected);
        }
    );
});
