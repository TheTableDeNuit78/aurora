import {
    AUDIO_RELAY_FRAGMENT_MICROSECONDS,
    buildAudioRelayArgs,
    buildAudioRelayProbeArgs,
    buildAudioRelayTsArgs,
    normalizeRelayStart,
} from './audio-relay-args';

const URL = 'http://panel.example:8080/movie/u/p/42.mkv';

function after(args: string[], flag: string): string | undefined {
    const index = args.indexOf(flag);
    return index >= 0 ? args[index + 1] : undefined;
}

describe('buildAudioRelayTsArgs (a DLNA TV: MPEG-TS it can jump in)', () => {
    it('the same input as the MP4 — headers, reconnect, -ss before -i, picture copied, sound AAC — then MPEG-TS on stdout', () => {
        const source = {
            url: URL,
            userAgent: 'VLC/3.0',
            referer: 'http://panel.example/',
        };
        for (const start of [0, 300]) {
            const ts = buildAudioRelayTsArgs(source, start);
            const mp4 = buildAudioRelayArgs(source, start);
            // Everything up to -dn is the same command.
            const input = mp4.slice(0, mp4.indexOf('-dn') + 1);
            expect(ts.slice(0, input.length)).toEqual(input);
            expect(after(ts, '-f')).toBe('mpegts');
            expect(ts[ts.length - 1]).toBe('pipe:1');
            expect(ts).not.toContain('-movflags');
        }
    });

    it("its clock shifted by the start, so the TV reads the film's own time after a jump (0:05:00 read 0:05:04, 16:01); none from the start", () => {
        expect(buildAudioRelayTsArgs({ url: URL }, 0)).not.toContain(
            '-output_ts_offset'
        );
        const jumped = buildAudioRelayTsArgs({ url: URL }, 300.4567);
        expect(after(jumped, '-ss')).toBe('300.457');
        expect(after(jumped, '-output_ts_offset')).toBe('300.457');
        // An output option: after -i, before -f.
        expect(jumped.indexOf('-output_ts_offset')).toBeGreaterThan(
            jumped.indexOf('-i')
        );
        expect(jumped.indexOf('-output_ts_offset')).toBeLessThan(
            jumped.indexOf('-f')
        );
        expect(buildAudioRelayTsArgs({ url: URL }, Number.NaN)).not.toContain(
            '-ss'
        );
    });
});

describe('buildAudioRelayArgs', () => {
    it('copies the picture, turns the sound into AAC stereo and writes fragmented MP4 to stdout', () => {
        const args = buildAudioRelayArgs({ url: URL }, 0);

        expect(after(args, '-i')).toBe(URL);
        expect(after(args, '-c:v')).toBe('copy');
        expect(after(args, '-c:a')).toBe('aac');
        expect(after(args, '-ac')).toBe('2');
        expect(after(args, '-f')).toBe('mp4');
        expect(args[args.length - 1]).toBe('pipe:1');
        expect(args).toEqual(
            expect.arrayContaining(['-map', '0:v:0?', '-map', '0:a:0?'])
        );
    });

    it('C288: for the PC player, every sound track (0:a?), each in AAC stereo; the rest of the command unchanged', () => {
        for (const start of [0, 300]) {
            const first = buildAudioRelayArgs({ url: URL }, start);
            const every = buildAudioRelayArgs({ url: URL }, start, true);
            expect(every).toEqual(
                expect.arrayContaining(['-map', '0:v:0?', '-map', '0:a?'])
            );
            expect(every).not.toContain('0:a:0?');
            // `-c:a aac -ac 2` with no stream index applies to every track.
            expect(after(every, '-c:a')).toBe('aac');
            expect(after(every, '-ac')).toBe('2');
            expect(
                every.map((arg) => (arg === '0:a?' ? '0:a:0?' : arg))
            ).toEqual(first);
        }
    });

    it('C288: the TV keeps its first sound track only — MPEG-TS, and the MP4 by default (its server leaves it off)', () => {
        expect(buildAudioRelayTsArgs({ url: URL }, 0)).toContain('0:a:0?');
        expect(buildAudioRelayTsArgs({ url: URL }, 0)).not.toContain('0:a?');
        expect(buildAudioRelayArgs({ url: URL }, 0)).toContain('0:a:0?');
        expect(buildAudioRelayArgs({ url: URL }, 0, false)).not.toContain(
            '0:a?'
        );
    });

    it('C416 A: for the phone, the one sound track it chose (0:a:N?); the rest of the command unchanged', () => {
        for (const start of [0, 300]) {
            const first = buildAudioRelayArgs({ url: URL }, start);
            const second = buildAudioRelayArgs({ url: URL }, start, 1);
            expect(second).toEqual(
                expect.arrayContaining(['-map', '0:v:0?', '-map', '0:a:1?'])
            );
            expect(second).not.toContain('0:a?');
            expect(second).not.toContain('0:a:0?');
            expect(
                second.map((arg) => (arg === '0:a:1?' ? '0:a:0?' : arg))
            ).toEqual(first);
        }
        // The track 0 is the first, as without a choice.
        expect(buildAudioRelayArgs({ url: URL }, 0, 0)).toEqual(
            buildAudioRelayArgs({ url: URL }, 0)
        );
    });

    it('writes an edit list (delay_moov), which makes Chromium start exactly at the jump', () => {
        const flags = after(buildAudioRelayArgs({ url: URL }, 13), '-movflags');

        expect(flags).toContain('delay_moov');
        expect(flags).toContain('frag_keyframe');
        expect(flags).not.toContain('empty_moov');
    });

    it('cuts a fragment at least every 0.25 s of film, not only at each keyframe (5-5)', () => {
        for (const start of [0, 13]) {
            const args = buildAudioRelayArgs({ url: URL }, start);

            expect(AUDIO_RELAY_FRAGMENT_MICROSECONDS).toBe(250000);
            expect(after(args, '-frag_duration')).toBe('250000');
            // An output option: after the input, before the format.
            expect(args.indexOf('-frag_duration')).toBeGreaterThan(
                args.indexOf('-i')
            );
            expect(args.indexOf('-frag_duration')).toBeLessThan(
                args.indexOf('-f')
            );
        }
    });

    it('seeks before -i, and not at all from the start', () => {
        const fromStart = buildAudioRelayArgs({ url: URL }, 0);
        const jumped = buildAudioRelayArgs({ url: URL }, 1234.5);

        expect(fromStart).not.toContain('-ss');
        expect(jumped.indexOf('-ss')).toBeGreaterThanOrEqual(0);
        expect(jumped.indexOf('-ss')).toBeLessThan(jumped.indexOf('-i'));
        expect(after(jumped, '-ss')).toBe('1234.5');
    });

    it('C658 B: from the keyframe before a second, its sound kept, its picture named to say which', () => {
        const near = (start: number) =>
            buildAudioRelayArgs({ url: URL }, start, false, [], false, true);
        const args = near(60);
        // The margin: without it, a keyframe's own second lands on the one before.
        expect(after(args, '-noaccurate_seek')).toBe('-ss');
        expect(after(args, '-ss')).toBe('60.131');
        expect(args.indexOf('-ss')).toBeLessThan(args.indexOf('-i'));
        expect(after(args, '-metadata:s:v:0')).toBe(
            'handler_name=aurora-start:----------'
        );
        expect(near(0)).toEqual(buildAudioRelayArgs({ url: URL }, 0));
        expect(buildAudioRelayArgs({ url: URL }, 60)).not.toContain(
            '-noaccurate_seek'
        );
    });

    it('sends the playlist User-Agent, Referer and Origin, one header per line', () => {
        const args = buildAudioRelayArgs(
            {
                url: URL,
                userAgent: ' VLC/3.0 ',
                referer: 'http://panel.example/',
                origin: 'http://panel.example',
            },
            0
        );

        expect(after(args, '-user_agent')).toBe('VLC/3.0');
        expect(after(args, '-headers')).toBe(
            'Referer: http://panel.example/\r\nOrigin: http://panel.example\r\n'
        );
        expect(args.indexOf('-headers')).toBeLessThan(args.indexOf('-i'));
    });

    it('never lets a header value add a header of its own', () => {
        const args = buildAudioRelayArgs(
            {
                url: URL,
                userAgent: 'UA\r\nCookie: stolen',
                referer: 'http://a/\nX-Evil: 1',
            },
            0
        );

        expect(after(args, '-user_agent')).toBe('UA Cookie: stolen');
        expect(after(args, '-headers')).toBe(
            'Referer: http://a/ X-Evil: 1\r\n'
        );
    });

    it('leaves out empty headers', () => {
        const args = buildAudioRelayArgs(
            { url: URL, userAgent: '  ', referer: null, origin: '' },
            0
        );

        expect(args).not.toContain('-user_agent');
        expect(args).not.toContain('-headers');
    });

    it('resumes a dropped connection', () => {
        const args = buildAudioRelayArgs({ url: URL }, 0);

        expect(after(args, '-reconnect')).toBe('1');
        expect(after(args, '-reconnect_streamed')).toBe('1');

        // 3R-RELAIS-COUPE-RELANCE-SANS-COMPTE-F1: on a shared account, the
        // player asks for the place first. Nothing else differs, to the byte.
        const at = args.indexOf('-reconnect');
        expect(args[at + 6]).toBe('-i');
        expect(buildAudioRelayArgs({ url: URL }, 0, false, [], true)).toEqual([
            ...args.slice(0, at),
            ...args.slice(at + 6),
        ]);
    });
});

describe('buildAudioRelayProbeArgs', () => {
    it('lists the tracks with the same headers, reading 1 MB at most and writing nothing', () => {
        const args = buildAudioRelayProbeArgs({
            url: URL,
            userAgent: 'VLC/3.0',
            origin: 'http://panel.example',
        });

        expect(after(args, '-user_agent')).toBe('VLC/3.0');
        expect(after(args, '-headers')).toBe(
            'Origin: http://panel.example\r\n'
        );
        expect(after(args, '-probesize')).toBe('1000000');
        expect(after(args, '-analyzeduration')).toBe('1000000');
        // The source is the last word: no output, no -ss, no -loglevel
        // error (the track list is printed at the info level).
        expect(args[args.length - 2]).toBe('-i');
        expect(args[args.length - 1]).toBe(URL);
        expect(args).not.toContain('-loglevel');
        expect(args).not.toContain('-ss');
    });
});

describe('normalizeRelayStart', () => {
    it.each([
        [0, 0],
        [-5, 0],
        [Number.NaN, 0],
        [Number.POSITIVE_INFINITY, 0],
        ['12.5', 12.5],
        ['abc', 0],
        [undefined, 0],
        [61.23456, 61.235],
    ])('%p → %p', (input, expected) => {
        expect(normalizeRelayStart(input)).toBe(expected);
    });
});

describe('buildAudioRelayArgs with subtitle tracks (C291 b)', () => {
    const source = {
        url: URL,
        userAgent: 'VLC/3.0',
        referer: 'http://panel.example/',
    };
    const tracks = [
        { index: 0, language: 'fre', title: '' },
        { index: 2, language: 'eng', title: 'SDH' },
    ];

    it("the MP4 output never changes; one WebVTT output per track, in order, on pipe:3, pipe:4…, on the film's clock", () => {
        const args = buildAudioRelayArgs(source, 61.3, true, tracks);
        const end = args.indexOf('pipe:1');
        expect(args.slice(0, end + 1)).toEqual(
            buildAudioRelayArgs(source, 61.3, true)
        );
        expect(args.slice(end + 1)).toEqual([
            '-map',
            '0:s:0?',
            '-c:s',
            'webvtt',
            '-output_ts_offset',
            '61.3',
            '-flush_packets',
            '1',
            '-f',
            'webvtt',
            'pipe:3',
            '-map',
            '0:s:2?',
            '-c:s',
            'webvtt',
            '-output_ts_offset',
            '61.3',
            '-flush_packets',
            '1',
            '-f',
            'webvtt',
            'pipe:4',
        ]);
    });

    it('without tracks, the command of before, to the byte; from the start, the offset is 0', () => {
        for (const start of [0, 300]) {
            expect(buildAudioRelayArgs(source, start, true, [])).toEqual(
                buildAudioRelayArgs(source, start, true)
            );
            expect(buildAudioRelayArgs(source, start, false, [])).toEqual(
                buildAudioRelayArgs(source, start)
            );
        }
        const fromStart = buildAudioRelayArgs(
            source,
            0,
            true,
            tracks.slice(0, 1)
        );
        expect(fromStart.slice(fromStart.indexOf('pipe:1') + 1)).toEqual([
            '-map',
            '0:s:0?',
            '-c:s',
            'webvtt',
            '-output_ts_offset',
            '0',
            '-flush_packets',
            '1',
            '-f',
            'webvtt',
            'pipe:3',
        ]);
        // The start as `-ss` has it: whole milliseconds.
        const jumped = buildAudioRelayArgs(source, 300.4567, true, tracks);
        expect(after(jumped, '-ss')).toBe('300.457');
        expect(after(jumped, '-output_ts_offset')).toBe('300.457');
    });

    it('16 outputs at most, the last on pipe:18', () => {
        const many = Array.from({ length: 20 }, (_, index) => ({
            index,
            language: 'eng',
            title: '',
        }));
        const args = buildAudioRelayArgs(source, 0, true, many);
        expect(args.filter((arg) => arg === 'webvtt')).toHaveLength(32);
        expect(args[args.length - 1]).toBe('pipe:18');
        expect(args).not.toContain('pipe:19');
    });
});

// 3R-FFMPEG-6-1-1-AUTRE-SOURCE-F5: ffmpeg 9.1 checks an https certificate by
// itself, where the 6.1.1 took any. The way out the playlists have is its too.
describe('the certificate of an https source', () => {
    const before = process.env.IPTVNATOR_ALLOW_INSECURE_TLS;
    const HTTPS = 'https://panel.example/movie/u/p/42.mkv';
    const commands = (url: string) => [
        buildAudioRelayArgs({ url, userAgent: 'VLC/3.0' }, 300, true),
        buildAudioRelayTsArgs({ url, userAgent: 'VLC/3.0' }, 300),
        buildAudioRelayProbeArgs({ url, userAgent: 'VLC/3.0' }),
    ];

    afterEach(() => {
        if (before === undefined) {
            delete process.env.IPTVNATOR_ALLOW_INSECURE_TLS;
        } else {
            process.env.IPTVNATOR_ALLOW_INSECURE_TLS = before;
        }
    });

    it('is checked: nothing tells ffmpeg to take any', () => {
        delete process.env.IPTVNATOR_ALLOW_INSECURE_TLS;
        for (const args of [...commands(HTTPS), ...commands(URL)]) {
            expect(args).not.toContain('-tls_verify');
        }
    });

    it('is not, once IPTVNATOR_ALLOW_INSECURE_TLS says so: told before -i, in every command', () => {
        process.env.IPTVNATOR_ALLOW_INSECURE_TLS = '1';
        for (const url of [HTTPS, HTTPS.replace('https', 'HTTPS')]) {
            for (const args of commands(url)) {
                expect(after(args, '-tls_verify')).toBe('0');
                expect(args.indexOf('-tls_verify')).toBeLessThan(
                    args.indexOf('-i')
                );
                expect(after(args, '-user_agent')).toBe('VLC/3.0');
            }
        }
    });

    it('is never spoken of before an http address: ffmpeg would stop on an option it does not find', () => {
        process.env.IPTVNATOR_ALLOW_INSECURE_TLS = '1';
        for (const args of commands(URL)) {
            expect(args).not.toContain('-tls_verify');
        }
    });
});
