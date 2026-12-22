import { ErrorDetails, ErrorTypes, type ErrorData } from 'hls.js';
import {
    PlaybackDiagnosticCode,
    classifyHlsPlaybackIssue,
    classifyMpegTsPlaybackIssue,
    classifyNativePlaybackIssue,
    classifyShakaPlaybackIssue,
    createHlsPlaybackEvidence,
    createMpegTsPlaybackEvidence,
    createPlaybackSourceMetadata,
    type PlaybackDiagnostic,
} from '@iptvnator/playback/util';
import { isServerBusyDiagnostic } from './playback-diagnostic-summary.util';
import {
    getDiagnosticDescriptionKey,
    getDiagnosticMeta,
    getDiagnosticTitleKey,
} from './playback-diagnostic-view.util';

/**
 * Idea 11 (CHOISIES.md:48-51): a provider that refuses new playback because
 * it is saturated (512 from Xtream panels, 429, 503) is named as such instead
 * of a generic "cannot load the stream".
 */
const BUSY = 'PLAYBACK_DIAGNOSTICS.SERVER_BUSY';
const NETWORK = 'PLAYBACK_DIAGNOSTICS.NETWORK_ERROR';
let tsSource: ReturnType<typeof createPlaybackSourceMetadata>;
beforeEach(() => {
    tsSource = createPlaybackSourceMetadata({
        url: 'http://provider.test/live/user/pass/1.ts',
        player: 'html5',
    });
});
let hlsSource: ReturnType<typeof createPlaybackSourceMetadata>;
beforeEach(() => {
    hlsSource = createPlaybackSourceMetadata({
        url: 'http://provider.test/live/user/pass/1.m3u8',
        player: 'html5',
    });
});

function mpegTs(status: number): PlaybackDiagnostic {
    return classifyMpegTsPlaybackIssue(
        createMpegTsPlaybackEvidence('NetworkError', 'HttpStatusCodeInvalid', {
            code: status,
            msg: 'provider',
        }),
        tsSource
    );
}

function hls(status: number, details: ErrorDetails): PlaybackDiagnostic {
    const issue = classifyHlsPlaybackIssue(
        createHlsPlaybackEvidence({
            type: ErrorTypes.NETWORK_ERROR,
            details,
            fatal: true,
            response: { code: status, text: 'provider' },
        } as unknown as ErrorData),
        hlsSource
    );
    if (!issue) throw new Error('Expected a fatal HLS diagnostic');
    return issue;
}

function native(status: number): PlaybackDiagnostic {
    return classifyNativePlaybackIssue(
        { code: 2, status, message: 'provider' },
        tsSource
    );
}

function shaka(status: number): PlaybackDiagnostic {
    const issue = classifyShakaPlaybackIssue(
        {
            code: 1001,
            category: 1,
            severity: 2,
            data: ['http://provider.test/a.mpd', status, 'body', {}, 1],
        },
        createPlaybackSourceMetadata({ url: 'http://provider.test/a.mpd' }),
        'terminal'
    );
    if (!issue) throw new Error('Expected a terminal Shaka diagnostic');
    return issue;
}

const engines: ReadonlyArray<
    readonly [string, (status: number) => PlaybackDiagnostic]
> = [
    ['mpegts.js', mpegTs],
    ['hls.js manifest', (s) => hls(s, ErrorDetails.MANIFEST_LOAD_ERROR)],
    ['hls.js segment', (s) => hls(s, ErrorDetails.FRAG_LOAD_ERROR)],
    ['the native element', native],
    ['Shaka', shaka],
];

const cases = engines.flatMap(([engine, create]) =>
    [429, 503, 512].map((status) => [engine, status, create] as const)
);

describe('server busy playback diagnostics (idea 11)', () => {
    it.each(cases)(
        '%s, HTTP %s: names a busy server, keeps the HTTP code shown',
        (_engine, status, create) => {
            const issue = create(status);

            expect(issue.code).toBe(PlaybackDiagnosticCode.NetworkError);
            expect(getDiagnosticTitleKey(issue)).toBe(`${BUSY}.TITLE`);
            expect(getDiagnosticDescriptionKey(issue, false, true)).toBe(
                `${BUSY}.DESCRIPTION`
            );
            expect(getDiagnosticDescriptionKey(issue, true, false)).toBe(
                `${BUSY}.DESCRIPTION`
            );
            expect(getDiagnosticMeta(issue)).toBe(`HTTP ${status}`);
            expect(isServerBusyDiagnostic(issue)).toBe(true);
        }
    );

    it.each([400, 404, 410, 500, 502, 504, 511, 513])(
        'mpegts.js, HTTP %s: stays a plain network error',
        (status) => {
            const issue = mpegTs(status);

            expect(isServerBusyDiagnostic(issue)).toBe(false);
            expect(getDiagnosticTitleKey(issue)).toBe(`${NETWORK}.TITLE`);
            expect(getDiagnosticDescriptionKey(issue, false, true)).toBe(
                `${NETWORK}.DESCRIPTION`
            );
        }
    );

    it('a network error without any HTTP code is not a busy server', () => {
        const issue = classifyMpegTsPlaybackIssue(
            createMpegTsPlaybackEvidence('NetworkError', 'Exception', {
                code: -1,
                msg: 'connection reset',
            }),
            tsSource
        );

        expect(issue.code).toBe(PlaybackDiagnosticCode.NetworkError);
        expect(isServerBusyDiagnostic(issue)).toBe(false);
        expect(getDiagnosticTitleKey(issue)).toBe(`${NETWORK}.TITLE`);
    });

    it('a refused segment (401, 403) keeps its own explanation', () => {
        for (const status of [401, 403]) {
            const issue = shaka(status);

            expect(isServerBusyDiagnostic(issue)).toBe(false);
            expect(getDiagnosticDescriptionKey(issue, false, true)).toBe(
                'PLAYBACK_DIAGNOSTICS.SEGMENT_ACCESS_DENIED'
            );
        }
    });

    it('only a network failure can be a busy server', () => {
        const decode: PlaybackDiagnostic = {
            ...mpegTs(503),
            code: PlaybackDiagnosticCode.MediaDecodeError,
        };

        expect(isServerBusyDiagnostic(decode)).toBe(false);
        expect(getDiagnosticTitleKey(decode)).toBe(
            'PLAYBACK_DIAGNOSTICS.MEDIA_DECODE_ERROR.TITLE'
        );
    });

    it("reads the code of the engine that failed, not another engine's", () => {
        const issue: PlaybackDiagnostic = {
            ...mpegTs(404),
            hls: hls(512, ErrorDetails.MANIFEST_LOAD_ERROR).hls,
        };

        expect(isServerBusyDiagnostic(issue)).toBe(false);
        expect(getDiagnosticTitleKey(issue)).toBe(`${NETWORK}.TITLE`);
    });
});
