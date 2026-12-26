import {
    audioRelayVerdict,
    parseAudioRelayBitRate,
    parseAudioRelayDuration,
    parseAudioRelayProbe,
} from './audio-relay-probe';

describe("parseAudioRelayBitRate (the DLNA TV's MPEG-TS length)", () => {
    it("reads the source's whole bit rate on its Duration line, not a track's", () => {
        expect(
            parseAudioRelayBitRate(
                "Input #0, matroska,webm, from 'http://panel.example/42.mkv':\n" +
                    '  Duration: 01:58:20.04, start: 0.000000, bitrate: 4012 kb/s\n' +
                    '  Stream #0:1(fre): Audio: eac3, 48000 Hz, 5.1(side), fltp, 640 kb/s\n'
            )
        ).toBe(4012);
    });

    it('gives null for N/A, zero, or a bit rate only on a track', () => {
        expect(
            parseAudioRelayBitRate('  Duration: N/A, start: 1.4, bitrate: N/A')
        ).toBeNull();
        expect(
            parseAudioRelayBitRate(
                '  Duration: 00:10:00.00, start: 0, bitrate: 0 kb/s'
            )
        ).toBeNull();
        expect(
            parseAudioRelayBitRate(
                '  Duration: 00:10:00.00, start: 0, bitrate: N/A\n' +
                    '  Stream #0:1: Audio: ac3, 48000 Hz, 5.1, fltp, 448 kb/s\n'
            )
        ).toBeNull();
        expect(parseAudioRelayBitRate('')).toBeNull();
    });
});

describe('parseAudioRelayDuration (C228 d: the length a TV is never told)', () => {
    it('reads hours, minutes and seconds with their hundredths', () => {
        expect(
            parseAudioRelayDuration(
                "Input #0, matroska,webm, from 'http://panel.example/42.mkv':\n" +
                    '  Duration: 01:58:20.04, start: 0.000000, bitrate: 4012 kb/s\n'
            )
        ).toBeCloseTo(7100.04, 5);
    });

    it('gives null for a live stream, a zero length, or nothing read', () => {
        expect(
            parseAudioRelayDuration('  Duration: N/A, start: 1.4, bitrate: N/A')
        ).toBeNull();
        expect(
            parseAudioRelayDuration('  Duration: 00:00:00.00, start: 0')
        ).toBeNull();
        expect(
            parseAudioRelayDuration('Server returned 403 Forbidden')
        ).toBeNull();
    });
});

// Lines as ffmpeg 7 prints them (ffmpeg-static 5.3.0, read on 17 Nov 2026).
const input = (name: string) =>
    `Input #0, matroska,webm, from 'http://panel.example/${name}':\n` +
    '  Duration: 00:00:30.00, start: 0.000000, bitrate: N/A\n';

describe('parseAudioRelayProbe', () => {
    it('reads the picture and every sound of an AC-3 film', () => {
        expect(
            parseAudioRelayProbe(
                input('film.mkv') +
                    '  Stream #0:0: Video: h264 (High), yuv420p(progressive), 1920x800\n' +
                    '  Stream #0:1(fre): Audio: eac3, 48000 Hz, 5.1(side), fltp, 640 kb/s (default)\r\n' +
                    '  Stream #0:2(eng): Audio: dts (DTS), 48000 Hz, 5.1(side), fltp, 1536 kb/s\n' +
                    '  Stream #0:3(fre): Subtitle: subrip\n'
            )
        ).toEqual({
            video: 'h264',
            videoSize: { height: 800, width: 1920 },
            audio: ['eac3', 'dts'],
        });
    });

    it('reads MPEG-TS ids and leaves the cover art aside', () => {
        expect(
            parseAudioRelayProbe(
                input('film.ts') +
                    '  Stream #0:0[0x1e0]: Video: mjpeg (Baseline), yuvj420p, 600x900, 90k tbr, 90k tbn (attached pic)\n' +
                    '  Stream #0:1[0x100]: Video: hevc (Main 10) ([36][0][0][0] / 0x0024), yuv420p10le(tv, bt709), 3840x2160 [SAR 1:1 DAR 16:9], 25 fps\n' +
                    '  Stream #0:2[0x101](fre): Audio: ac3 ([129][0][0][0] / 0x0081), 48000 Hz\n'
            )
        ).toEqual({
            video: 'hevc',
            videoSize: { height: 2160, width: 3840 },
            audio: ['ac3'],
        });
    });

    it('gives no size when ffmpeg read none', () => {
        const probe = parseAudioRelayProbe(
            input('cut.mkv') + '  Stream #0:0: Video: h264, none, 25 fps\n'
        );
        expect(probe?.video).toBe('h264');
        expect(probe).not.toHaveProperty('videoSize');
    });

    it('is null when ffmpeg never opened the source', () => {
        expect(
            parseAudioRelayProbe(
                'http://panel.example/film.mkv: Server returned 403 Forbidden (access denied)\n'
            )
        ).toBeNull();
        expect(parseAudioRelayProbe('')).toBeNull();
    });
});

describe('audioRelayVerdict', () => {
    it.each([
        ['an AC-3 sound and an H.264 picture', 'h264', ['ac3'], 'relay'],
        ['an HEVC picture', 'hevc', ['eac3'], 'relay'],
        ['an AV1 picture', 'av1', ['dts'], 'relay'],
        ['a VP9 picture', 'vp9', ['ac3'], 'relay'],
        ['a sound without a picture', null, ['ac3'], 'relay'],
        ['a silent film', 'h264', [], 'no-audio'],
        ['the silent VP8 clip of the e2e', 'vp8', [], 'no-audio'],
        [
            'a VP8 picture the MP4 cannot carry',
            'vp8',
            ['ac3'],
            'unsupported-video',
        ],
        ['an MPEG-4 Part 2 picture', 'mpeg4', ['ac3'], 'unsupported-video'],
    ] as const)('%s → %s', (_label, video, audio, verdict) => {
        expect(audioRelayVerdict({ video, audio: [...audio] })).toBe(verdict);
    });

    it('is unknown without a listing: the relay is tried, and gives the film back if it fails', () => {
        expect(audioRelayVerdict(null)).toBe('unknown');
    });
});
