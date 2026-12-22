import {
    AUDIO_RELAY_FRAGMENT_MICROSECONDS,
    buildAudioRelayArgs,
    buildAudioRelayProbeArgs,
    normalizeRelayStart,
} from './audio-relay-args';

const URL = 'http://panel.example:8080/movie/u/p/42.mkv';

function after(args: string[], flag: string): string | undefined {
    const index = args.indexOf(flag);
    return index >= 0 ? args[index + 1] : undefined;
}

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
