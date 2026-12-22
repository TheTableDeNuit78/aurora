import {
    AUDIO_RELAY_MAX_AUDIO_TRACKS,
    listedAudioTracks,
    listedTracks,
    parseAudioRelayAudioTracks,
    relayAudioTrack,
    relaySounds,
} from './audio-relay-track-listing';

// A film as a panel serves it: its French and English sounds, a commentary.
const FILM = [
    "Input #0, matroska,webm, from 'http://provider.example/movie/u/p/7.mkv':",
    '  Metadata:',
    '    title           : The film itself',
    '  Duration: 01:52:10.30, start: 0.000000, bitrate: 6210 kb/s',
    '  Stream #0:0: Video: h264 (High), yuv420p(progressive), 1920x800, 23.98 fps',
    '  Stream #0:1(fre): Audio: ac3, 48000 Hz, 5.1(side), fltp, 640 kb/s (default)',
    '    Metadata:',
    '      title           : VFF',
    '  Stream #0:2(eng): Audio: eac3, 48000 Hz, 5.1(side), fltp, 768 kb/s',
    '  Stream #0:3(und): Audio: aac (LC), 48000 Hz, stereo, fltp',
    '    Side data:',
    '      title           : not its title',
    '    Metadata:',
    '      title           : Commentaires',
    '  Stream #0:4(fre): Subtitle: subrip',
].join('\n');

describe('parseAudioRelayAudioTracks (C416 A, the phone names the PC its sound)', () => {
    it("lists every sound track with its place, its language and its own title", () => {
        expect(parseAudioRelayAudioTracks(FILM)).toEqual([
            { index: 0, language: 'fre', title: 'VFF' },
            { index: 1, language: 'eng', title: '' },
            { index: 2, language: '', title: 'Commentaires' },
        ]);
    });

    it('counts in the file order, a track listed under two programs once (an MPEG-TS)', () => {
        const stderr = [
            "Input #0, mpegts, from 'http://provider.example/live/u/p/9.ts':",
            '  Program 1',
            '  Stream #0:2[0x102](eng): Audio: aac (LC), 48000 Hz, stereo',
            '  Stream #0:1[0x101](fre): Audio: ac3, 48000 Hz, 5.1(side)',
            '  Program 2',
            '  Stream #0:1[0x101](fre): Audio: ac3, 48000 Hz, 5.1(side)',
        ].join('\n');

        expect(parseAudioRelayAudioTracks(stderr)).toEqual([
            { index: 0, language: 'fre', title: '' },
            { index: 1, language: 'eng', title: '' },
        ]);
    });

    it('gives the first 32 only', () => {
        const stderr = [
            "Input #0, matroska,webm, from 'film.mkv':",
            ...Array.from(
                { length: 40 },
                (_, i) => `  Stream #0:${i}(eng): Audio: aac`
            ),
        ].join('\n');

        const tracks = parseAudioRelayAudioTracks(stderr);
        expect(tracks).toHaveLength(AUDIO_RELAY_MAX_AUDIO_TRACKS);
        expect(AUDIO_RELAY_MAX_AUDIO_TRACKS).toBe(32);
        expect(tracks?.[31]).toEqual({ index: 31, language: 'eng', title: '' });
    });

    it('is null when ffmpeg never opened the film, empty for a film without sound', () => {
        expect(parseAudioRelayAudioTracks('Connection refused')).toBeNull();
        expect(
            parseAudioRelayAudioTracks(
                "Input #0, matroska,webm, from 'film.mkv':\n  Stream #0:0: Video: h264"
            )
        ).toEqual([]);
    });

    it('reads the subtitles apart: a track of one kind is never one of the other', () => {
        expect(listedTracks(FILM, 'Subtitle')).toEqual([
            { stream: 4, codec: 'subrip', language: 'fre', title: '' },
        ]);
        expect(listedTracks(FILM, 'Audio')?.map((t) => t.codec)).toEqual([
            'ac3',
            'eac3',
            'aac',
        ]);
    });
});

describe('relayAudioTrack (C416 A, `?audio=` of a relay stream)', () => {
    it.each([
        ['0', 0],
        ['1', 1],
        ['31', 31],
    ])('reads %s as the track %s', (raw, index) => {
        expect(relayAudioTrack(raw)).toBe(index);
    });

    it.each([
        ['nothing', null],
        ['an empty text', ''],
        ['32, past the last', '32'],
        ['three digits', '100'],
        ['a sign', '-1'],
        ['a decimal', '1.5'],
        ['a space', ' 1'],
        ['a word', 'en'],
        ['a filter', '0:a'],
    ])('reads %s as no choice', (_label, raw) => {
        expect(relayAudioTrack(raw)).toBeNull();
    });
});

describe('relaySounds (C416 A, the sounds a relay stream plays)', () => {
    const query = (text: string) => new URLSearchParams(text);

    it('plays the sound the address asks for, whatever the relay keeps', () => {
        expect(relaySounds(query('start=12&audio=1'), true)).toBe(1);
        expect(relaySounds(query('audio=0'), true)).toBe(0);
        expect(relaySounds(query('audio=2'), undefined)).toBe(2);
    });

    it('else every sound where the relay keeps them all, else the first', () => {
        expect(relaySounds(query('start=12'), true)).toBe(true);
        expect(relaySounds(query('audio=en'), true)).toBe(true);
        expect(relaySounds(query(''), false)).toBe(false);
        expect(relaySounds(query('start=0'), undefined)).toBe(false);
    });
});

describe("listedTracks (C416 A, the edges of ffmpeg's listing)", () => {
    // The titles of a film's sound tracks, its listing given line by line.
    const titles = (...lines: string[]) =>
        listedTracks(
            ["Input #0, matroska,webm, from 'film.mkv':", ...lines].join('\n'),
            'Audio'
        )?.map((track) => track.title);

    it('reads on across a blank line inside a track', () => {
        expect(
            titles(
                '  Stream #0:1(fre): Audio: ac3',
                '    Metadata:',
                '',
                '      title           : VFF'
            )
        ).toEqual(['VFF']);
    });

    it("ends a track at a line back at its own indent (a second program's)", () => {
        expect(
            titles(
                '  Program 1',
                '  Stream #0:1[0x101](fre): Audio: ac3',
                '  Program 2',
                '    Metadata:',
                '      title           : The second program'
            )
        ).toEqual(['']);
    });

    it('ends the metadata at a line at its indent (side data after it)', () => {
        expect(
            titles(
                '  Stream #0:1(eng): Audio: eac3',
                '    Metadata:',
                '      handler_name    : SoundHandler',
                '    Side data:',
                '      title           : not its title'
            )
        ).toEqual(['']);
    });

    it('keeps the first title of a track listed twice', () => {
        expect(
            titles(
                '  Program 1',
                '  Stream #0:1[0x101](fre): Audio: ac3',
                '    Metadata:',
                '      title           : VFF',
                '  Program 2',
                '  Stream #0:1[0x101](fre): Audio: ac3',
                '    Metadata:',
                '      title           : VFQ'
            )
        ).toEqual(['VFF']);
    });

    it('reads a title that says « Stream # » as a title', () => {
        expect(
            titles(
                '  Stream #0:1(eng): Audio: aac',
                '    Metadata:',
                '      title           : Stream #2 commentary'
            )
        ).toEqual(['Stream #2 commentary']);
    });

    it("ends a track at another kind's Stream line, even more indented", () => {
        expect(
            titles(
                '  Stream #0:1(fre): Audio: ac3',
                '    Stream #0:2: Video: h264',
                '      Metadata:',
                '        title           : The picture'
            )
        ).toEqual(['']);
    });

    it("ends a track at a line in the listing's first column", () => {
        expect(
            titles(
                '  Stream #0:1(fre): Audio: ac3',
                'At least one output file must be specified',
                '    Metadata:',
                '      title           : not its title'
            )
        ).toEqual(['']);
    });

    it('reads the title under other metadata before it', () => {
        expect(
            titles(
                '  Stream #0:1(fre): Audio: ac3',
                '    Metadata:',
                '      handler_name    : SoundHandler',
                '      title           : VFF'
            )
        ).toEqual(['VFF']);
    });

    it('reads a title up to a lone carriage return', () => {
        expect(
            titles(
                '  Stream #0:1(fre): Audio: ac3',
                '    Metadata:',
                '      title           : VFF\rnext'
            )
        ).toEqual(['VFF']);
    });

    it('takes no original_title for the title', () => {
        expect(
            titles(
                '  Stream #0:1(fre): Audio: ac3',
                '    Metadata:',
                '      original_title  : Le film'
            )
        ).toEqual(['']);
    });
});

describe('listedAudioTracks (C416 A, what an inspection tells)', () => {
    it("tells the film's sounds, and none when ffmpeg opened nothing", () => {
        expect(listedAudioTracks(FILM).audioTracks).toEqual(
            parseAudioRelayAudioTracks(FILM)
        );
        expect(listedAudioTracks(FILM).audioTracks.length).toBeGreaterThan(1);
        expect(listedAudioTracks('Connection refused')).toEqual({
            audioTracks: [],
        });
    });
});
