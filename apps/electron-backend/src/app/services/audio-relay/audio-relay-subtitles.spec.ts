import { PassThrough } from 'node:stream';
import {
    AUDIO_RELAY_MAX_CUES_PER_TRACK,
    AudioRelaySessionSubtitles,
    AudioRelaySubtitleStore,
    listedSubtitles,
    parseAudioRelaySubtitleTracks,
    readSubtitlePipe,
    WebVttCueReader,
    type WebVttCue,
} from './audio-relay-subtitles';

// The real probe the 1 read (fre text, a PGS picture track, eng text « SDH »).
const PROBE = [
    "Input #0, matroska,webm, from 'film.mkv':",
    '  Stream #0:0: Video: h264 (Constrained Baseline), yuv420p(tv, progressive), 640x360, 25 fps',
    '  Stream #0:1: Audio: ac3, 48000 Hz, mono, fltp, 96 kb/s',
    '  Stream #0:2(fre): Subtitle: subrip (default)',
    '    Metadata:',
    '      DURATION        : 00:00:10.005000000',
    '  Stream #0:3: Subtitle: hdmv_pgs_subtitle, 1920x1080',
    '    Metadata:',
    '      DURATION        : 00:00:09.000000000',
    '  Stream #0:4(eng): Subtitle: subrip',
    '    Metadata:',
    '      title           : SDH',
].join('\n');

const cue = (
    startSeconds: number,
    endSeconds: number,
    text: string
): WebVttCue => ({
    startSeconds,
    endSeconds,
    text,
});

describe('parseAudioRelaySubtitleTracks', () => {
    it('lists the text tracks only, each with its place among ALL the subtitles, its language and its title', () => {
        expect(parseAudioRelaySubtitleTracks(PROBE)).toEqual([
            { index: 0, language: 'fre', title: '' },
            { index: 2, language: 'eng', title: 'SDH' },
        ]);
    });

    it('null when ffmpeg never opened the film', () => {
        expect(parseAudioRelaySubtitleTracks('Connection refused')).toBeNull();
        expect(
            parseAudioRelaySubtitleTracks(
                'http://panel.example/movie/u/p/42.mkv: Server returned 403 Forbidden (access denied)'
            )
        ).toBeNull();
    });

    it('reads the MP4 form, its id in brackets', () => {
        expect(
            parseAudioRelaySubtitleTracks(
                'Input #0, mov,mp4,m4a\n  Stream #0:2[0x3](fre): Subtitle: mov_text (tx3g / 0x67337874), 0 kb/s'
            )
        ).toEqual([{ index: 0, language: 'fre', title: '' }]);
    });

    it('none for a film without subtitles, every text codec of the list, and picture ones told only without a text one', () => {
        const without =
            "Input #0, matroska,webm, from 'film.mkv':\n  Stream #0:0: Video: h264\n  Stream #0:1(fre): Audio: ac3";
        expect(parseAudioRelaySubtitleTracks(without)).toEqual([]);
        // 3R-MENU-SOUS-TITRES-EN-IMAGE-DIT-AUCUN-F4: each picture codec by
        // name; one nobody here knows is never called a picture.
        const listedWith = (codec: string) =>
            listedSubtitles(
                `${without}\n  Stream #0:2(fre): Subtitle: ${codec}`
            );
        for (const codec of [
            'hdmv_pgs_subtitle (pgssub), 1920x1080',
            'dvd_subtitle (dvdsub), 720x576',
            'dvb_subtitle ([6][0][0][0] / 0x0006)',
            'xsub',
        ]) {
            expect(listedWith(codec)).toStrictEqual({
                subtitles: [],
                pictureSubtitlesOnly: true,
            });
        }
        expect(listedWith('dvb_teletext')).toStrictEqual({ subtitles: [] });
        expect(listedSubtitles(without)).toStrictEqual({ subtitles: [] });
        expect(listedSubtitles('Connection refused')).toStrictEqual({
            subtitles: [],
        });
        expect(Object.keys(listedSubtitles(PROBE))).toEqual(['subtitles']);
        const codecs = [
            'subrip',
            'srt',
            'ass',
            'ssa',
            'mov_text',
            'webvtt',
            'text',
        ];
        const listing = [
            "Input #0, matroska,webm, from 'film.mkv':",
            ...codecs.map((codec, i) => `  Stream #0:${i}: Subtitle: ${codec}`),
            '  Stream #0:7(fre): Subtitle: dvd_subtitle (dvdsub), 720x576',
            '  Stream #0:8(fre): Subtitle: dvb_subtitle ([6][0][0][0] / 0x0006)',
        ].join('\n');
        expect(
            parseAudioRelaySubtitleTracks(listing)?.map((track) => track.index)
        ).toEqual([0, 1, 2, 3, 4, 5, 6]);
    });

    it('16 text tracks at most: the first ones', () => {
        const listing = [
            "Input #0, matroska,webm, from 'film.mkv':",
            '  Stream #0:0: Video: h264',
            ...Array.from(
                { length: 20 },
                (_, i) => `  Stream #0:${i + 1}(eng): Subtitle: subrip`
            ),
        ].join('\n');
        const tracks = parseAudioRelaySubtitleTracks(listing);
        expect(tracks).toHaveLength(16);
        expect(tracks?.[0].index).toBe(0);
        expect(tracks?.[15].index).toBe(15);
    });

    it("takes the title from its own track's Metadata only, never the film's nor the next track's", () => {
        const listing = [
            "Input #0, matroska,webm, from 'film.mkv':",
            '  Metadata:',
            '    title           : The film itself',
            '  Stream #0:0: Video: h264',
            '  Stream #0:1(fre): Subtitle: ass',
            '    Metadata:',
            '      title           : Forced: signs',
            '    Side data:',
            '      title           : not a title',
            '  Stream #0:2(eng): Subtitle: subrip',
            '  Stream #0:3: Attachment: ttf',
            '    Metadata:',
            '      title           : a font',
            '  Stream #0:4(und): Subtitle: subrip',
            'At least one output file must be specified',
        ].join('\r\n');
        expect(parseAudioRelaySubtitleTracks(listing)).toEqual([
            { index: 0, language: 'fre', title: 'Forced: signs' },
            { index: 1, language: 'eng', title: '' },
            // `und`: the file names no language.
            { index: 2, language: '', title: '' },
        ]);
    });

    it('counts places in the file order, a track listed twice (two programs) once', () => {
        const listing = [
            "Input #0, mpegts, from 'film.ts':",
            '  Program 2',
            '    Stream #0:3[0x103](eng): Subtitle: subrip',
            '  Program 1',
            '    Stream #0:2[0x102](fre): Subtitle: hdmv_pgs_subtitle',
            '    Stream #0:3[0x103](eng): Subtitle: subrip',
        ].join('\n');
        expect(parseAudioRelaySubtitleTracks(listing)).toEqual([
            { index: 1, language: 'eng', title: '' },
        ]);
    });
});

describe('WebVttCueReader', () => {
    it('reads a block cut inside a time, the hours, several lines of text, CRLF, and skips the WEBVTT header', () => {
        const reader = new WebVttCueReader();
        const first = reader.push('WEBVTT\n\n01:01.005 --> 01:02.0');
        const second = reader.push(
            '05\nBonjour 61\n\n01:00:03.250 --> 01:00:04.000\r\nLigne 1\r\nLigne 2\r\n\r\n'
        );
        expect(first).toEqual([]);
        expect(second.map((line) => line.text)).toEqual([
            'Bonjour 61',
            'Ligne 1\nLigne 2',
        ]);
        expect(second[0].startSeconds).toBeCloseTo(61.005, 3);
        expect(second[0].endSeconds).toBeCloseTo(62.005, 3);
        expect(second[1].startSeconds).toBeCloseTo(3603.25, 3);
        expect(second[1].endSeconds).toBeCloseTo(3604, 3);
    });

    it('a CRLF cut between its CR and its LF is not a blank line', () => {
        const reader = new WebVttCueReader();
        expect(
            reader.push('WEBVTT\r\n\r\n00:05.000 --> 00:06.000\r\nLigne 1\r')
        ).toEqual([]);
        expect(reader.push('\nLigne 2\r\n\r\n')).toEqual([
            cue(5, 6, 'Ligne 1\nLigne 2'),
        ]);
    });

    it('ffmpeg writes the blank line BEFORE each cue: flush gives the waiting cue once whole, never a half one', () => {
        const reader = new WebVttCueReader();
        // As ffmpeg's muxer writes it, one packet per chunk.
        expect(reader.push('WEBVTT\n')).toEqual([]);
        expect(reader.flush()).toEqual([]);
        expect(reader.push('\n01:01.005 --> 01:02.005\nBonjour 61\n')).toEqual(
            []
        );
        expect(reader.flush().map((line) => line.text)).toEqual(['Bonjour 61']);
        expect(reader.flush()).toEqual([]);
        // A time cut in two, then a text without its line end: not yet.
        expect(reader.push('\n01:03.005 --> 01:0')).toEqual([]);
        expect(reader.flush()).toEqual([]);
        expect(reader.push('4.005\nBonjour')).toEqual([]);
        expect(reader.flush()).toEqual([]);
        expect(reader.push(' 63\n')).toEqual([]);
        expect(reader.flush()).toEqual([cue(63.005, 64.005, 'Bonjour 63')]);
    });

    it('end gives the last block, then nothing', () => {
        const reader = new WebVttCueReader();
        expect(reader.push('WEBVTT\n\n00:01.000 --> 00:02.500\nFin')).toEqual(
            []
        );
        expect(reader.end()).toEqual([cue(1, 2.5, 'Fin')]);
        expect(reader.end()).toEqual([]);
    });

    it('skips what cannot be read, an identifier and cue settings are fine', () => {
        const reader = new WebVttCueReader();
        const cues = reader.push(
            [
                'WEBVTT',
                '',
                'NOTE made by ffmpeg',
                '',
                'garbage --> more garbage',
                'text',
                '',
                '00:09.000 --> 00:08.000',
                'ends before it starts',
                '',
                '00:61.000 --> 00:62.000',
                'sixty-one seconds',
                '',
                '00:10.000 --> 00:11.000',
                '',
                'cue-7',
                '00:12.000 --> 00:13.000 align:start position:10%',
                '<i>Italique</i>',
                '',
                '',
                '',
                '00:14.000 --> 00:15.000',
                'Après trois lignes vides',
                '',
                '',
            ].join('\n')
        );
        expect(cues).toEqual([
            cue(12, 13, '<i>Italique</i>'),
            cue(14, 15, 'Après trois lignes vides'),
        ]);
    });

    it('drops a block that never ends instead of growing without bound', () => {
        const reader = new WebVttCueReader();
        reader.push(`WEBVTT\n\n00:01.000 --> 00:02.000\n${'x'.repeat(70000)}`);
        expect(reader.end()).toEqual([]);
        expect(reader.push('\n\n00:03.000 --> 00:04.000\nOK\n\n')).toEqual([
            cue(3, 4, 'OK'),
        ]);
    });
});

describe('readSubtitlePipe', () => {
    it('reads the pipe to its end, gives the waiting cue once the pipe is quiet, and the last one at the end', async () => {
        const pipe = new PassThrough();
        const got: WebVttCue[] = [];
        readSubtitlePipe(pipe, (cues) => got.push(...cues));
        pipe.write('WEBVTT\n');
        pipe.write(Buffer.from('\n00:01.000 --> 00:02.000\nÉté\n'));
        await new Promise((resolve) => setTimeout(resolve, 20));
        // Not yet: the rest of the cue may still come.
        expect(got).toEqual([]);
        await new Promise((resolve) => setTimeout(resolve, 150));
        expect(got).toEqual([cue(1, 2, 'Été')]);

        pipe.write('\n00:03.000 --> 00:04.000\nDernière\n');
        pipe.end();
        await new Promise((resolve) => setImmediate(resolve));
        await new Promise((resolve) => setImmediate(resolve));
        expect(got).toEqual([cue(1, 2, 'Été'), cue(3, 4, 'Dernière')]);
        expect(pipe.readableEnded).toBe(true);
    });

    it('a UTF-8 letter cut between two chunks stays whole', async () => {
        const pipe = new PassThrough();
        const got: WebVttCue[] = [];
        readSubtitlePipe(pipe, (cues) => got.push(...cues));
        const bytes = Buffer.from('WEBVTT\n\n00:01.000 --> 00:02.000\nÉté\n\n');
        const cut = bytes.indexOf(0xc3) + 1;
        pipe.write(bytes.subarray(0, cut));
        pipe.write(bytes.subarray(cut));
        pipe.end();
        await new Promise((resolve) => setImmediate(resolve));
        await new Promise((resolve) => setImmediate(resolve));
        expect(got).toEqual([cue(1, 2, 'Été')]);
    });

    it('a pipe that breaks keeps what was read and throws nothing', async () => {
        const pipe = new PassThrough();
        const got: WebVttCue[] = [];
        readSubtitlePipe(pipe, (cues) => got.push(...cues));
        pipe.write('WEBVTT\n\n00:01.000 --> 00:02.000\nAvant\n\n');
        await new Promise((resolve) => setImmediate(resolve));
        pipe.destroy(new Error('EPIPE'));
        await new Promise((resolve) => setImmediate(resolve));
        await new Promise((resolve) => setImmediate(resolve));
        expect(got).toEqual([cue(1, 2, 'Avant')]);
    });
});

describe('AudioRelaySubtitleStore', () => {
    const FRE = { index: 0, language: 'fre', title: '' };

    it('tracks null while not known; the lines since `after`, each kept once, `after` brought within bounds', () => {
        const store = new AudioRelaySubtitleStore();
        expect(store.read(0)).toEqual({ tracks: null, cues: [], next: 0 });
        store.setTracks([FRE]);
        store.add(0, [
            cue(61.005, 62.005, 'Bonjour 61'),
            cue(63, 64, 'Bonjour 63'),
        ]);
        // A jump: ffmpeg writes the line under way again, then a new one.
        store.add(0, [cue(63, 64, 'Bonjour 63'), cue(65, 66, 'Bonjour 65')]);
        // The same times on another track, or another text, are other lines.
        store.add(2, [cue(63, 64, 'Bonjour 63')]);
        store.add(0, [cue(63, 64, 'Hello 63')]);
        expect(
            store.read(0).cues.map((line) => `${line.track}:${line.text}`)
        ).toEqual([
            '0:Bonjour 61',
            '0:Bonjour 63',
            '0:Bonjour 65',
            '2:Bonjour 63',
            '0:Hello 63',
        ]);
        expect(store.read(2)).toEqual({
            tracks: [FRE],
            cues: [
                {
                    track: 0,
                    startSeconds: 65,
                    endSeconds: 66,
                    text: 'Bonjour 65',
                },
                {
                    track: 2,
                    startSeconds: 63,
                    endSeconds: 64,
                    text: 'Bonjour 63',
                },
                {
                    track: 0,
                    startSeconds: 63,
                    endSeconds: 64,
                    text: 'Hello 63',
                },
            ],
            next: 5,
        });
        expect(store.read(5)).toEqual({ tracks: [FRE], cues: [], next: 5 });
        expect(store.read(99)).toEqual({ tracks: [FRE], cues: [], next: 5 });
        expect(store.read(-3).cues).toHaveLength(5);
        expect(store.read(Number.NaN).cues).toHaveLength(5);
        expect(store.read(3.7).cues).toHaveLength(2);
        expect(store.read(Number.POSITIVE_INFINITY).cues).toHaveLength(0);
    });

    it('5 000 lines per track at most: the new ones are left, the other tracks go on', () => {
        const store = new AudioRelaySubtitleStore([FRE]);
        const many = Array.from(
            { length: AUDIO_RELAY_MAX_CUES_PER_TRACK + 10 },
            (_, i) => cue(i, i + 0.5, `Ligne ${i}`)
        );
        store.add(0, many);
        store.add(1, [cue(1, 2, 'Other track')]);
        const cues = store.read(0).cues;
        expect(AUDIO_RELAY_MAX_CUES_PER_TRACK).toBe(5000);
        expect(cues.filter((line) => line.track === 0)).toHaveLength(5000);
        expect(cues[4999].text).toBe('Ligne 4999');
        expect(cues[cues.length - 1]).toEqual({
            track: 1,
            startSeconds: 1,
            endSeconds: 2,
            text: 'Other track',
        });
    });

    it('hands out copies: a reader cannot change what is kept', () => {
        const store = new AudioRelaySubtitleStore([FRE]);
        store.add(0, [cue(1, 2, 'A')]);
        const read = store.read(0);
        read.cues[0].text = 'changed';
        read.tracks?.push({ index: 9, language: 'x', title: '' });
        expect(store.read(0)).toEqual({
            tracks: [FRE],
            cues: [{ track: 0, startSeconds: 1, endSeconds: 2, text: 'A' }],
            next: 1,
        });
    });
});

describe('AudioRelaySessionSubtitles', () => {
    it('lists the tracks once, none when the listing fails again or throws', async () => {
        const listed = new AudioRelaySessionSubtitles(null);
        const list = jest.fn().mockResolvedValue({
            subtitles: [{ index: 1, language: 'eng', title: 'SDH' }],
        });
        await Promise.all([listed.listOnce(list), listed.listOnce(list)]);
        await listed.listOnce(list);
        expect(list).toHaveBeenCalledTimes(1);
        expect(listed.tracks).toEqual([
            { index: 1, language: 'eng', title: 'SDH' },
        ]);

        const unknown = new AudioRelaySessionSubtitles(undefined);
        await unknown.listOnce(() => Promise.resolve({}));
        expect(unknown.tracks).toEqual([]);
        expect(unknown.store.read(0)).toStrictEqual({
            tracks: [],
            cues: [],
            next: 0,
        });

        // 3R-MENU-SOUS-TITRES-EN-IMAGE-DIT-AUCUN-F4: the player is told.
        const pictures = new AudioRelaySessionSubtitles(null);
        await pictures.listOnce(() =>
            Promise.resolve({ subtitles: [], pictureSubtitlesOnly: true })
        );
        expect(pictures.store.read(0)).toStrictEqual({
            tracks: [],
            cues: [],
            next: 0,
            pictureSubtitlesOnly: true,
        });

        const broken = new AudioRelaySessionSubtitles(null);
        await broken.listOnce(() => Promise.reject(new Error('spawn EACCES')));
        expect(broken.tracks).toEqual([]);
    });

    it('reads pipe:3 as the first track, pipe:4 as the second, and nothing else', async () => {
        const session = new AudioRelaySessionSubtitles([
            { index: 0, language: 'fre', title: '' },
            { index: 2, language: 'eng', title: 'SDH' },
        ]);
        const stdio = [
            null,
            new PassThrough(),
            new PassThrough(),
            new PassThrough(),
            new PassThrough(),
        ];
        session.readPipes({ stdio });
        const settle = async () => {
            for (let i = 0; i < 3; i += 1) {
                await new Promise((resolve) => setImmediate(resolve));
            }
        };
        (stdio[4] as PassThrough).end(
            'WEBVTT\n\n00:01.000 --> 00:02.000\nHello\n'
        );
        await settle();
        (stdio[3] as PassThrough).end(
            'WEBVTT\n\n00:01.000 --> 00:02.000\nBonjour\n'
        );
        await settle();
        expect(session.store.read(0).cues).toEqual([
            { track: 2, startSeconds: 1, endSeconds: 2, text: 'Hello' },
            { track: 0, startSeconds: 1, endSeconds: 2, text: 'Bonjour' },
        ]);
        // stdout and stderr are the relay's own, never read here.
        expect((stdio[1] as PassThrough).listenerCount('data')).toBe(0);
        expect((stdio[2] as PassThrough).listenerCount('data')).toBe(0);
        // A process without extra pipes: nothing read, nothing thrown.
        expect(() => session.readPipes({})).not.toThrow();
    });
});
