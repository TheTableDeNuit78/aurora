import { type PlaybackDiagnostic } from '@iptvnator/playback/util';
import { createDiagnosticReport } from './playback-diagnostic-report.util';

const issue: PlaybackDiagnostic = {
    code: 'network-error',
    source: 'shaka',
    player: 'html5',
    sourceUrl: 'https://user:secret@private.test/live.mpd?token=secret',
    container: 'mpd',
    audioCodecs: ['opus'],
    videoCodecs: ['avc1.640028'],
    drmSystems: ['widevine'],
    httpStatus: 403,
    nativeErrorMessage: 'secret',
    details: 'secret',
    shaka: {
        category: 'network',
        severity: 'critical',
        engineCode: 1001,
        stage: 'segment',
        failure: 'network',
        disposition: 'terminal',
    },
};

describe('safe diagnostic report', () => {
    it('copies bounded facts without raw URLs, messages or user agent', () => {
        const report = createDiagnosticReport(
            issue,
            '1.0.0',
            'Mozilla/5.0 (Macintosh) Electron/42 secret'
        );
        expect(JSON.parse(report)).toMatchObject({
            app: 'Aurora',
            appVersion: '1.0.0',
            os: 'macOS',
            runtime: 'electron',
            code: 'network-error',
            engine: 'shaka',
            player: 'html5',
            stage: 'segment',
            engineCode: 1001,
            httpStatus: 403,
            drmSystems: ['widevine'],
            videoCodecs: ['avc1.640028'],
        });
        for (const secret of [
            'secret',
            'private.test',
            'Mozilla',
            'sourceUrl',
            'nativeErrorMessage',
        ])
            expect(report).not.toContain(secret);
    });
    it('rejects unexpected strings even when a caller breaks the types', () => {
        const report = createDiagnosticReport(
            {
                ...issue,
                code: 'secret',
                source: 'secret',
                player: 'secret',
                container: 'secret',
                videoCodecs: ['secret'],
                audioCodecs: ['https://secret'],
                drmSystems: ['secret'],
                httpStatus: Infinity,
                nativeErrorCode: NaN,
                shaka: {
                    ...issue.shaka,
                    stage: 'secret',
                    engineCode: 'secret',
                },
            } as unknown as PlaybackDiagnostic,
            'secret',
            'secret'
        );
        expect(report).not.toContain('secret');
        expect(report).not.toContain('null');
    });
    // 3R-DIAG-SANS-CAUSE-F5 (Hugo, 10 Dec 2026 at 02:07): his phone's copy
    // after +10 s in Prison Break S01E11 said « unsupported-container,
    // native, html5, 4 » — neither the jump, nor where, nor the server.
    describe('what happened, for Hugo’s jump in an .mkv', () => {
        const jump: PlaybackDiagnostic = {
            code: 'network-error',
            source: 'native',
            player: 'html5',
            sourceUrl:
                'http://provider.test:8080/series/HUGO/MY_PASS/921625.mkv',
            container: 'mkv',
            audioCodecs: [],
            videoCodecs: [],
            nativeErrorCode: 2,
            nativeErrorMessage:
                'PipelineStatus::PIPELINE_ERROR_READ: FFmpegDemuxer: data source error',
            sourceReadBefore: true,
            moment: {
                phase: 'seek',
                positionSeconds: 1611.73,
                durationSeconds: 2623.4,
                positionBuffered: false,
            },
        };
        const read = (
            issue: PlaybackDiagnostic,
            provider?: Parameters<typeof createDiagnosticReport>[3]
        ) =>
            JSON.parse(
                createDiagnosticReport(issue, '0.25.0', 'Android', provider)
            );

        it('says the jump, the second, the film’s length, whether it was downloaded, and Chromium’s name for it', () => {
            expect(read(jump)).toMatchObject({
                code: 'network-error',
                engine: 'native',
                nativeErrorCode: 2,
                nativeErrorKind: 'PIPELINE_ERROR_READ',
                phase: 'seek',
                positionSeconds: 1611,
                durationSeconds: 2623,
                positionBuffered: false,
                sourceReadBefore: true,
                container: 'matroska',
            });
            const report = createDiagnosticReport(jump, '0.25.0', 'Android');
            for (const secret of ['provider.test', 'HUGO', 'MY_PASS', '921625'])
                expect(report).not.toContain(secret);
        });

        // 3R-STRYKER-C-D-OUBLIE-F4 (the 4th window, 10 Dec 2026): the
        // allowlist's edges, left open by the tests above.
        it('keeps Chromium’s name alone or before « : », up to 64 letters, and only from a text', () => {
            const kind = (nativeErrorMessage: unknown) =>
                read({
                    ...jump,
                    nativeErrorMessage,
                } as unknown as PlaybackDiagnostic).nativeErrorKind;
            expect(kind('MEDIA_ELEMENT_ERROR')).toBe('MEDIA_ELEMENT_ERROR');
            const longest = `A_${'B'.repeat(62)}`;
            expect(longest).toHaveLength(64);
            expect(kind(`${longest}: data source error`)).toBe(longest);
            expect(kind(`${longest}C: data source error`)).toBeUndefined();
            expect(kind(['PIPELINE_ERROR_READ: x'])).toBeUndefined();
        });

        // DEFAUT-TELEPHONE-TITANIUM-COUPE-A-LA-REPRISE-F4 (Hugo, 29 Dec 2026):
        // his phone said « CONNECTION_FAILED », never what the network said.
        it('says the network’s own word after Android’s name, and that word alone', () => {
            const said = (nativeErrorMessage: unknown) => {
                const { nativeErrorKind, nativeErrorCause } = read({
                    ...jump,
                    nativeErrorMessage,
                } as unknown as PlaybackDiagnostic);
                return [nativeErrorKind, nativeErrorCause];
            };
            const android = 'ERROR_CODE_IO_NETWORK_CONNECTION_FAILED';
            for (const word of [
                'ERR_EMPTY_RESPONSE',
                'ERR_HTTP2_PROTOCOL_ERROR',
            ])
                expect(said(`${android}: ${word}`)).toEqual([android, word]);
            for (const rest of [
                '',
                ' 404',
                ': MY_PASS',
                ': ERR_FAILED at http://u:MY_PASS@provider.test/x.mkv',
                `: ERR_${'A'.repeat(49)}`,
            ])
                expect(said(`${android}${rest}`)[1]).toBeUndefined();
            expect(said([`${android}: ERR_FAILED`])[1]).toBeUndefined();
        });

        it('takes a second only from a number, an empty body only from a yes or a no, and names « x-mpegurl » m3u8', () => {
            expect(
                read({
                    ...jump,
                    moment: { ...jump.moment, positionSeconds: '5' },
                } as unknown as PlaybackDiagnostic).positionSeconds
            ).toBeUndefined();
            expect(
                read(jump, {
                    probe: 'answered',
                    httpStatus: 200,
                    emptyBody: 'yes',
                } as unknown as Parameters<typeof createDiagnosticReport>[3])
                    .providerEmptyBody
            ).toBeUndefined();
            expect(read({ ...jump, container: 'x-mpegurl' }).container).toBe(
                'm3u8'
            );
        });

        it('names the « Reprendre » that found the server shut, and nothing it cannot prove', () => {
            expect(
                read({
                    ...jump,
                    code: 'network-error',
                    nativeErrorCode: 4,
                    nativeErrorMessage: 'MEDIA_ELEMENT_ERROR: Format error',
                    moment: {
                        phase: 'load',
                        positionSeconds: 1601,
                        durationSeconds: Number.NaN,
                        positionBuffered: false,
                    },
                })
            ).toEqual(
                expect.objectContaining({
                    nativeErrorKind: 'MEDIA_ELEMENT_ERROR',
                    phase: 'load',
                    positionSeconds: 1601,
                })
            );
            const never = read({
                ...jump,
                sourceReadBefore: undefined,
                nativeErrorMessage: '',
                moment: undefined,
            });
            for (const key of [
                'nativeErrorKind',
                'nativeErrorCause',
                'phase',
                'positionSeconds',
                'durationSeconds',
                'positionBuffered',
                'sourceReadBefore',
                'providerProbe',
            ])
                expect(never).not.toHaveProperty(key);
        });

        // 3R-SAUT-BLOQUE-SANS-MESSAGE-F4: stuck without a byte, no error.
        it('says how long a jump stayed stuck when no error came, a whole second count only', () => {
            const stuck: PlaybackDiagnostic = {
                ...jump,
                nativeErrorCode: undefined,
                nativeErrorMessage: undefined,
                stalledSeconds: 10,
            };
            expect(read(stuck)).toMatchObject({
                code: 'network-error',
                engine: 'native',
                phase: 'seek',
                sourceReadBefore: true,
                stalledSeconds: 10,
            });
            expect(read(stuck)).not.toHaveProperty('nativeErrorCode');
            expect(read(jump)).not.toHaveProperty('stalledSeconds');
            for (const stalledSeconds of [0, -3, 3601, 2.5, Number.NaN])
                expect(read({ ...stuck, stalledSeconds })).not.toHaveProperty(
                    'stalledSeconds'
                );
            expect(read({ ...stuck, stalledSeconds: 3600 })).toMatchObject({
                stalledSeconds: 3600,
            });
            expect(read({ ...stuck, stalledSeconds: 1 })).toMatchObject({
                stalledSeconds: 1,
            });
        });

        it('takes Chromium’s name from the message’s head only — never a word of an address', () => {
            for (const message of [
                'Failed to load http://u:MY_PASS@provider.test/x.mkv',
                'Error: MY_PASS',
                'see MEDIA_ELEMENT_ERROR',
                'PASSWORD',
                'lowercase_words: here',
            ]) {
                const report = createDiagnosticReport(
                    { ...jump, nativeErrorMessage: message },
                    '0.25.0',
                    'Android'
                );
                expect(JSON.parse(report)).not.toHaveProperty(
                    'nativeErrorKind'
                );
                expect(report).not.toContain('MY_PASS');
            }
        });

        it('names each container once, a MIME subtype as its file', () => {
            for (const [container, named] of [
                ['mkv', 'matroska'],
                ['x-matroska', 'matroska'],
                ['quicktime', 'mov'],
                ['x-msvideo', 'avi'],
                ['mp2t', 'mpegts'],
                ['vnd.apple.mpegurl', 'm3u8'],
                ['dash+xml', 'mpd'],
                ['m4v', 'm4v'],
                ['wmv', 'wmv'],
                ['mp4', 'mp4'],
            ])
                expect(read({ ...jump, container }).container).toBe(named);
            expect(read({ ...jump, container: 'php' })).not.toHaveProperty(
                'container'
            );
        });

        it('drops a moment a caller broke', () => {
            for (const moment of [
                {
                    phase: 'secret',
                    positionSeconds: -1,
                    durationSeconds: Number.POSITIVE_INFINITY,
                    positionBuffered: 'secret',
                },
                {
                    phase: null,
                    positionSeconds: Number.NaN,
                    durationSeconds: 8 * 24 * 3600,
                    positionBuffered: 1,
                },
                {
                    phase: 'load',
                    positionSeconds: '12',
                    durationSeconds: null,
                    positionBuffered: null,
                },
            ]) {
                const report = read({
                    ...jump,
                    moment,
                } as unknown as PlaybackDiagnostic);
                expect(report).not.toHaveProperty('positionSeconds');
                expect(report).not.toHaveProperty('durationSeconds');
                expect(report).not.toHaveProperty('positionBuffered');
                if (moment.phase !== 'load')
                    expect(report).not.toHaveProperty('phase');
            }
            // The edges: 0 s and a week are kept.
            expect(
                read({
                    ...jump,
                    moment: {
                        phase: 'load',
                        positionSeconds: 0,
                        durationSeconds: 7 * 24 * 3600,
                        positionBuffered: true,
                    },
                })
            ).toMatchObject({
                positionSeconds: 0,
                durationSeconds: 7 * 24 * 3600,
                positionBuffered: true,
            });
        });

        it('says what the host’s probe heard of the server — its status only when it answered', () => {
            expect(read(jump, { probe: 'unavailable' })).toMatchObject({
                providerProbe: 'unavailable',
            });
            expect(read(jump, { probe: 'none' })).toMatchObject({
                providerProbe: 'none',
            });
            // His provider at 04:13: « 200 », 17 bytes of « FAILED TO CONNECT ».
            expect(
                read(jump, {
                    probe: 'answered',
                    httpStatus: 200,
                    emptyBody: true,
                    silent: true,
                })
            ).toMatchObject({
                providerProbe: 'answered',
                providerHttpStatus: 200,
                providerEmptyBody: true,
                providerSilent: true,
            });
            const refused = read(jump, {
                probe: 'unreachable',
                httpStatus: 0,
                emptyBody: false,
                silent: false,
                accountInUse: true,
            });
            expect(refused).toMatchObject({
                providerProbe: 'unreachable',
                accountInUse: true,
            });
            for (const key of [
                'providerHttpStatus',
                'providerEmptyBody',
                'providerSilent',
            ])
                expect(refused).not.toHaveProperty(key);
            const broken = read(jump, {
                probe: 'secret',
                httpStatus: 0,
                emptyBody: 'secret',
                silent: 'secret',
                accountInUse: 1,
            } as unknown as Parameters<typeof createDiagnosticReport>[3]);
            for (const key of [
                'providerProbe',
                'providerHttpStatus',
                'providerEmptyBody',
                'providerSilent',
                'accountInUse',
            ])
                expect(broken).not.toHaveProperty(key);
            expect(
                read(jump, { probe: 'answered', httpStatus: 0 })
            ).not.toHaveProperty('providerHttpStatus');
        });

        it('says what the account answered for a cut film, and the tries made (C647 B)', () => {
            expect(
                read(jump, {
                    probe: 'unavailable',
                    cut: { place: 'full', attempts: 1 },
                })
            ).toMatchObject({ accountPlace: 'full', restartAttempts: 1 });
            for (const cut of [
                null,
                { place: null, attempts: 4 },
                { place: 'http://provider.test/HUGO', attempts: '1' },
            ]) {
                const report = read(jump, {
                    probe: 'unavailable',
                    cut,
                } as unknown as Parameters<typeof createDiagnosticReport>[3]);
                expect(report).not.toHaveProperty('accountPlace');
                expect(report).not.toHaveProperty('restartAttempts');
            }
        });
    });

    it('does not carry another engine’s evidence', () => {
        expect(
            JSON.parse(
                createDiagnosticReport(
                    { ...issue, source: 'native' },
                    '1.0.0',
                    'Linux'
                )
            )
        ).not.toHaveProperty('stage');
    });
});
