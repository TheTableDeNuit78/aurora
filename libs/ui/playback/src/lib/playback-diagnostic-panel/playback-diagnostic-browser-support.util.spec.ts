import {
    PlaybackDiagnosticCode,
    PlaybackDiagnosticSource,
    type PlaybackDiagnostic,
} from '@iptvnator/playback/util';
import {
    asksBrowserSupport,
    BROWSER_SUPPORT_PROBES,
    mergeBrowserSupport,
    probeBrowserDecoding,
    probeBrowserMediaSupport,
} from './playback-diagnostic-browser-support.util';
import { createDiagnosticReport } from './playback-diagnostic-report.util';

/**
 * 3R-DIAG-NATIF-CANPLAYTYPE-F4 (Hugo's phone, 11 Dec 2026 at 23:16:
 * « unsupported-container », a native 4, a .mkv his PC reads): the copied
 * diagnostic of a refusal of the native player says what this browser reads.
 */
const REFUSED: PlaybackDiagnostic = {
    code: PlaybackDiagnosticCode.UnsupportedContainer,
    source: PlaybackDiagnosticSource.Native,
    sourceUrl: 'http://provider.example/movie/user/pass/7.mkv',
    container: 'matroska',
    player: 'html5',
    audioCodecs: [],
    videoCodecs: [],
    nativeErrorCode: 4,
};

/** A phone that reads H.264 and AAC, never Matroska nor AC-3. */
function phoneView(options: {
    readonly canPlayType?: (type: string) => string;
    readonly isTypeSupported?: (type: string) => boolean;
    readonly decodingInfo?: (
        configuration: MediaDecodingConfiguration
    ) => Promise<MediaCapabilitiesDecodingInfo>;
}) {
    return {
        document: {
            createElement: () => ({ canPlayType: options.canPlayType }),
        },
        navigator: options.decodingInfo
            ? { mediaCapabilities: { decodingInfo: options.decodingInfo } }
            : {},
        ...(options.isTypeSupported
            ? { MediaSource: { isTypeSupported: options.isTypeSupported } }
            : {}),
    } as unknown as Window;
}

const readsH264AndAac = (type: string) =>
    type.includes('avc1') || type.includes('mp4a') ? 'probably' : '';

describe('what the browser reads, for a refusal of the native player', () => {
    it('is asked for a native 4 or 3 the app never read — never for a network failure or another engine', () => {
        expect(asksBrowserSupport(REFUSED)).toBe(true);
        expect(asksBrowserSupport({ ...REFUSED, nativeErrorCode: 3 })).toBe(
            true
        );
        expect(asksBrowserSupport({ ...REFUSED, sourceReadBefore: true })).toBe(
            false
        );
        expect(asksBrowserSupport({ ...REFUSED, nativeErrorCode: 2 })).toBe(
            false
        );
        expect(
            asksBrowserSupport({
                ...REFUSED,
                source: PlaybackDiagnosticSource.Shaka,
            })
        ).toBe(false);
    });

    it('names canPlayType and isTypeSupported for each fixed type, at once', () => {
        const support = probeBrowserMediaSupport(
            phoneView({
                canPlayType: (type) =>
                    type === 'video/x-matroska'
                        ? 'maybe'
                        : readsH264AndAac(type),
                isTypeSupported: (type) => !type.includes('ac-3'),
            })
        );

        expect(support['matroska']).toEqual({
            file: 'maybe',
            mediaSource: true,
        });
        expect(support['matroska-h264']).toEqual({
            file: 'probably',
            mediaSource: true,
        });
        expect(support['mp4-ac3']).toEqual({ file: 'no', mediaSource: false });
        expect(Object.keys(support)).toEqual(
            BROWSER_SUPPORT_PROBES.map((probe) => probe.id)
        );
    });

    it('says nothing of what the browser cannot be asked, or throws on', () => {
        expect(probeBrowserMediaSupport(null)).toEqual({});
        expect(probeBrowserMediaSupport(phoneView({}))).toEqual({});
        expect(
            probeBrowserMediaSupport(
                phoneView({
                    canPlayType: () => {
                        throw new Error('boom');
                    },
                    isTypeSupported: () => {
                        throw new Error('boom');
                    },
                })
            )
        ).toEqual({});
    });

    it('asks decodingInfo for a file and for MediaSource, only the types with codecs', async () => {
        const asked: MediaDecodingConfiguration[] = [];
        const support = await probeBrowserDecoding(
            phoneView({
                decodingInfo: async (configuration) => {
                    asked.push(configuration);
                    const type =
                        configuration.video?.contentType ??
                        configuration.audio?.contentType ??
                        '';
                    return {
                        supported:
                            configuration.type === 'file'
                                ? !type.includes('ec-3')
                                : !type.includes('ac-3') &&
                                  !type.includes('ec-3'),
                        smooth: true,
                        powerEfficient: true,
                    } as MediaCapabilitiesDecodingInfo;
                },
            })
        );

        expect(support['matroska']).toBeUndefined();
        expect(
            asked.some(
                (configuration) =>
                    configuration.video?.contentType === 'video/x-matroska'
            )
        ).toBe(false);
        expect(support['mp4-ac3']).toEqual({
            decodingFile: true,
            decodingMediaSource: false,
        });
        expect(support['mp4-eac3']).toEqual({
            decodingFile: false,
            decodingMediaSource: false,
        });
        expect(support['mp4-h264']).toEqual({
            decodingFile: true,
            decodingMediaSource: true,
        });
        const video = asked.find(
            (configuration) => configuration.video !== undefined
        )?.video;
        expect(video).toMatchObject({ width: 1920, height: 1080 });
    });

    it('takes a refusal or a silence of decodingInfo for no answer', async () => {
        expect(await probeBrowserDecoding(phoneView({}))).toEqual({});
        expect(
            await probeBrowserDecoding(
                phoneView({
                    decodingInfo: () => Promise.reject(new TypeError('no')),
                })
            )
        ).toEqual({});
        expect(
            await probeBrowserDecoding(
                phoneView({ decodingInfo: () => new Promise(() => undefined) }),
                5
            )
        ).toEqual({});
    });

    it('puts both answers side by side', () => {
        expect(
            mergeBrowserSupport(
                { 'mp4-ac3': { file: 'no', mediaSource: false } },
                {
                    'mp4-ac3': {
                        decodingFile: true,
                        decodingMediaSource: false,
                    },
                }
            )
        ).toEqual({
            'mp4-ac3': {
                file: 'no',
                mediaSource: false,
                decodingFile: true,
                decodingMediaSource: false,
            },
        });
    });
});

describe('the copied diagnostic with the browser’s answers', () => {
    const copy = (support?: unknown) =>
        JSON.parse(
            createDiagnosticReport(
                REFUSED,
                '1.0.0',
                'Mozilla/5.0 (Linux; Android 14)',
                undefined,
                support as never
            )
        );

    it('copies each fixed type’s answers, nothing more', () => {
        const report = copy({
            matroska: { file: 'no', mediaSource: false },
            'mp4-ac3': {
                file: 'no',
                mediaSource: false,
                decodingFile: true,
                decodingMediaSource: false,
            },
        });

        expect(report.browserSupport).toEqual({
            matroska: { file: 'no', mediaSource: false },
            'mp4-ac3': {
                file: 'no',
                mediaSource: false,
                decodingFile: true,
                decodingMediaSource: false,
            },
        });
    });

    it('drops a value or a type outside its closed set, even when a caller breaks the types', () => {
        const report = copy({
            matroska: { file: 'secret', mediaSource: 'secret' },
            'http://secret': { file: 'probably' },
            'mp4-h264': { file: 'probably', decodingFile: 'secret' },
        });

        expect(report.browserSupport).toEqual({
            'mp4-h264': { file: 'probably' },
        });
        expect(JSON.stringify(report)).not.toContain('secret');
    });

    it('has no such entry when nothing was asked', () => {
        expect(copy(undefined)).not.toHaveProperty('browserSupport');
        expect(copy({})).not.toHaveProperty('browserSupport');
    });
});
