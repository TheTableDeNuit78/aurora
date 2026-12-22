import {
    buildAudioRelayHlsArgs,
    buildAudioRelayHlsPlaylist,
    HLS_TS_OFFSET_SECONDS,
    type HlsSegment,
    HlsSegmentCutter,
    hlsSegmentBytes,
    hlsSegmentCount,
    HlsSegmentStore,
    type Mp4Box,
    Mp4BoxSplitter,
    type Mp4Tracks,
    parseFragmentTime,
    parseTracks,
} from './audio-relay-hls-boxes';

// Boxes written by hand, field by field, as ISO/IEC 14496-12 lays them out.
function u32(...values: number[]): Buffer {
    const buffer = Buffer.alloc(values.length * 4);
    values.forEach((value, at) => buffer.writeUInt32BE(value >>> 0, at * 4));
    return buffer;
}

const u64 = (value: number): Buffer =>
    u32(Math.floor(value / 2 ** 32), value % 2 ** 32);

function box(type: string, ...parts: Buffer[]): Buffer {
    const body = Buffer.concat(parts);
    const header = Buffer.alloc(8);
    header.writeUInt32BE(8 + body.length, 0);
    header.write(type, 4, 'latin1');
    return Buffer.concat([header, body]);
}

/** A box with a 64-bit size (`size` = 1, then `largesize`). */
function largeBox(type: string, body: Buffer): Buffer {
    const header = Buffer.alloc(16);
    header.writeUInt32BE(1, 0);
    header.write(type, 4, 'latin1');
    u64(16 + body.length).copy(header, 8);
    return Buffer.concat([header, body]);
}

/** A "full box": its version and flags come first. */
function full(
    type: string,
    version: number,
    flags: number,
    ...parts: Buffer[]
): Buffer {
    return box(type, u32(((version << 24) | flags) >>> 0), ...parts);
}

function trak(id: number, handler: string, timescale: number, version = 0) {
    const times = version === 1 ? u32(0, 0, 0, 0) : u32(0, 0);
    return box(
        'trak',
        full('tkhd', version, 3, times, u32(id, 0)),
        box(
            'mdia',
            full('mdhd', version, 0, times, u32(timescale, 0)),
            full('hdlr', 0, 0, u32(0), Buffer.from(handler), u32(0, 0, 0))
        )
    );
}

const trex = (id: number, duration: number, flags: number) =>
    full('trex', 0, 0, u32(id, 1, duration, 0, flags));

/** `mvhd`'s fields start with zeros: opened as boxes, they would throw. */
const mvhd = full('mvhd', 0, 0, u32(0, 0, 1000, 0), Buffer.alloc(80));

const MOOV = box(
    'moov',
    mvhd,
    trak(2, 'soun', 48_000),
    trak(1, 'vide', 90_000, 1),
    box('mvex', trex(1, 3600, 0x10000), trex(2, 1024, 0))
);

interface TfhdFields {
    readonly base?: boolean;
    readonly description?: boolean;
    readonly duration?: number;
    readonly size?: number;
    readonly flags?: number;
}

function tfhd(track: number, fields: TfhdFields = {}): Buffer {
    let flags = 0x20000; // default-base-is-moof
    const parts = [u32(track)];
    // In the order of the box: each field only when its flag is set.
    const optional: Array<[number, Buffer | null]> = [
        [0x1, fields.base ? u64(1234) : null],
        [0x2, fields.description ? u32(1) : null],
        [0x8, fields.duration === undefined ? null : u32(fields.duration)],
        [0x10, fields.size === undefined ? null : u32(fields.size)],
        [0x20, fields.flags === undefined ? null : u32(fields.flags)],
    ];
    for (const [bit, field] of optional) {
        if (!field) continue;
        flags |= bit;
        parts.push(field);
    }
    return full('tfhd', 0, flags, ...parts);
}

const tfdt = (ticks: number, version = 0) =>
    version === 1
        ? full('tfdt', 1, 0, u64(ticks))
        : full('tfdt', 0, 0, u32(ticks));

interface Sample {
    readonly duration?: number;
    readonly size?: number;
    readonly flags?: number;
    readonly cto?: number;
}

const SAMPLE_FIELDS: ReadonlyArray<readonly [number, keyof Sample]> = [
    [0x100, 'duration'],
    [0x200, 'size'],
    [0x400, 'flags'],
    [0x800, 'cto'],
];

function trun(samples: Sample[], first?: number): Buffer {
    const present = SAMPLE_FIELDS.filter(
        ([, key]) => samples.length > 0 && samples[0][key] !== undefined
    );
    let flags = 0x1; // data-offset-present, as ffmpeg writes it
    for (const [bit] of present) flags |= bit;
    const parts = [u32(samples.length), u32(0)];
    if (first !== undefined) {
        flags |= 0x4;
        parts.push(u32(first));
    }
    for (const sample of samples) {
        for (const [, key] of present) parts.push(u32(sample[key] ?? 0));
    }
    return full('trun', 0, flags, ...parts);
}

const moof = (...trafs: Buffer[]) =>
    box('moof', full('mfhd', 0, 0, u32(1)), ...trafs);

const traf = (...parts: Buffer[]) => box('traf', ...parts);

describe('Mp4BoxSplitter', () => {
    const stream = [
        box('ftyp', Buffer.from('isom')),
        MOOV,
        box('moof', Buffer.alloc(40, 7)),
        largeBox('mdat', Buffer.alloc(300, 9)),
    ];

    it('gives back whole boxes, whatever the chunks', () => {
        const all = Buffer.concat(stream);
        for (const step of [1, 3, 64, all.length]) {
            const splitter = new Mp4BoxSplitter();
            const boxes: Mp4Box[] = [];
            for (let at = 0; at < all.length; at += step) {
                boxes.push(...splitter.push(all.subarray(at, at + step)));
            }
            expect(boxes.map((item) => item.type)).toEqual([
                'ftyp',
                'moov',
                'moof',
                'mdat',
            ]);
            boxes.forEach((item, at) =>
                expect(item.bytes.equals(stream[at])).toBe(true)
            );
        }
    });

    it('keeps an unfinished box for the next chunk', () => {
        const splitter = new Mp4BoxSplitter();
        const two = Buffer.concat([stream[0], stream[2]]);
        const first = splitter.push(
            Buffer.concat([two, stream[1].subarray(0, 10)])
        );
        expect(first.map((item) => item.type)).toEqual(['ftyp', 'moof']);
        expect(splitter.push(stream[1].subarray(10, 20))).toEqual([]);
        const rest = splitter.push(stream[1].subarray(20));
        expect(rest).toHaveLength(1);
        expect(rest[0].bytes.equals(MOOV)).toBe(true);
    });

    it('refuses a size that cannot end on a pipe', () => {
        expect(() => new Mp4BoxSplitter().push(u32(0, 0x6d646174))).toThrow(
            /size 0/
        );
        expect(() => new Mp4BoxSplitter().push(u32(4, 0x6d646174))).toThrow(
            /size 4/
        );
        const huge = u32(0xffffffff, 0x6d646174);
        expect(() => new Mp4BoxSplitter().push(huge)).toThrow(/size/);
    });
});

describe('parseTracks', () => {
    it('reads each track, the picture first, without opening mvhd', () => {
        const tracks = parseTracks(MOOV);
        expect(tracks?.main).toBe(1);
        expect(tracks?.byId.get(1)).toEqual({
            id: 1,
            handler: 'vide',
            timescale: 90_000,
            defaultDuration: 3600,
            defaultFlags: 0x10000,
        });
        expect(tracks?.byId.get(2)).toEqual({
            id: 2,
            handler: 'soun',
            timescale: 48_000,
            defaultDuration: 1024,
            defaultFlags: 0,
        });
    });

    it('takes the sound as the main track of a film without a picture', () => {
        const moov = box('moov', mvhd, trak(2, 'soun', 44_100));
        const tracks = parseTracks(moov);
        expect(tracks?.main).toBe(2);
        expect(tracks?.byId.get(2)?.defaultDuration).toBe(0);
    });

    it('gives null for no track or a cut box', () => {
        expect(parseTracks(box('moov', mvhd))).toBeNull();
        const cut = box('moov', u32(500), Buffer.from('trak'), u32(0));
        expect(parseTracks(cut)).toBeNull();
    });
});

describe('parseFragmentTime', () => {
    let tracks: Mp4Tracks;
    beforeEach(() => {
        tracks = parseTracks(MOOV) as Mp4Tracks;
    });

    it('reads tfdt v1, the samples durations and first_sample_flags', () => {
        const ticks = (HLS_TS_OFFSET_SECONDS + 2.5) * 90_000;
        const fragment = moof(
            traf(
                tfhd(2, { base: true, description: true }),
                tfdt(480_000),
                trun([{ duration: 1024 }])
            ),
            traf(
                tfhd(1, { base: true, description: true }),
                tfdt(ticks, 1),
                trun(
                    [
                        { duration: 3600, size: 5, cto: 0 },
                        { duration: 1800, size: 5, cto: 0 },
                    ],
                    0x02000000
                ),
                trun([{ duration: 5400, size: 5, cto: 0 }])
            )
        );
        expect(parseFragmentTime(fragment, tracks)).toEqual({
            start: HLS_TS_OFFSET_SECONDS + 2.5,
            duration: 0.12,
            sync: true,
        });
    });

    it('falls back on tfhd defaults, after its optional fields', () => {
        const fragment = moof(
            traf(
                tfhd(1, {
                    description: true,
                    duration: 3000,
                    size: 9,
                    flags: 0x10000,
                }),
                tfdt(900_000),
                trun([{ size: 5 }, { size: 5 }, { size: 5 }])
            )
        );
        expect(parseFragmentTime(fragment, tracks)).toEqual({
            start: 10,
            duration: 0.1,
            sync: false,
        });
    });

    it('falls back on trex, and reads the first sample own flags', () => {
        const fragment = moof(
            traf(
                tfhd(1),
                tfdt(1_800_000),
                trun([
                    { size: 5, flags: 0 },
                    { size: 5, flags: 0x10000 },
                ])
            )
        );
        expect(parseFragmentTime(fragment, tracks)).toEqual({
            start: 20,
            duration: 0.08,
            sync: true,
        });
        const nonSync = moof(traf(tfhd(1), tfdt(1_800_000), trun([{}])));
        expect(parseFragmentTime(nonSync, tracks)?.sync).toBe(false);
    });

    it('uses the sound when the picture has no sample in the fragment', () => {
        const fragment = moof(
            traf(tfhd(2), tfdt(48_000 * 39), trun([{}, {}, {}]))
        );
        const time = parseFragmentTime(fragment, tracks);
        expect(time?.start).toBe(39);
        expect(time?.duration).toBeCloseTo((3 * 1024) / 48_000, 9);
    });

    it('gives null for an unknown track, no tfdt or a cut trun', () => {
        const unknown = moof(traf(tfhd(7), tfdt(0), trun([{}])));
        expect(parseFragmentTime(unknown, tracks)).toBeNull();
        const noTfdt = moof(traf(tfhd(1), trun([{}])));
        expect(parseFragmentTime(noTfdt, tracks)).toBeNull();
        const run = trun([{ duration: 1 }, { duration: 1 }]);
        // sample_count says 3, after the header and the version and flags.
        run.writeUInt32BE(3, 12);
        const cut = moof(traf(tfhd(1), tfdt(0), run));
        expect(parseFragmentTime(cut, tracks)).toBeNull();
        const short = trun([{ duration: 1 }]).subarray(0, -4);
        const cutBox = moof(traf(tfhd(1), tfdt(0), short));
        expect(parseFragmentTime(cutBox, tracks)).toBeNull();
    });
});

describe('the playlist', () => {
    function extinf(playlist: string): number[] {
        return playlist
            .split('\n')
            .filter((line) => line.startsWith('#EXTINF:'))
            .map((line) => Number(line.slice(8, -1)));
    }

    it('lists the whole film on a grid of 6 s, the last one shorter', () => {
        const playlist = buildAudioRelayHlsPlaylist(40, 6);
        const lengths = extinf(playlist);
        expect(lengths).toEqual([6, 6, 6, 6, 6, 6, 4]);
        expect(lengths.reduce((sum, value) => sum + value, 0)).toBeCloseTo(
            40,
            3
        );
        const lines = playlist.split('\n');
        expect(lines.slice(0, 7)).toEqual([
            '#EXTM3U',
            '#EXT-X-VERSION:7',
            '#EXT-X-TARGETDURATION:6',
            '#EXT-X-MEDIA-SEQUENCE:0',
            '#EXT-X-PLAYLIST-TYPE:VOD',
            '#EXT-X-INDEPENDENT-SEGMENTS',
            '#EXT-X-MAP:URI="init.mp4"',
        ]);
        expect(lines.filter((line) => line.endsWith('.m4s'))).toEqual(
            ['0', '1', '2', '3', '4', '5', '6'].map((k) => `${k}.m4s`)
        );
        expect(playlist.endsWith('#EXT-X-ENDLIST\n')).toBe(true);
    });

    it('joins a sliver to the segment before, and says it is longer', () => {
        expect(hlsSegmentCount(36.3, 6)).toBe(6);
        const playlist = buildAudioRelayHlsPlaylist(36.3, 6);
        const lengths = extinf(playlist);
        expect(lengths).toEqual([6, 6, 6, 6, 6, 6.3]);
        expect(playlist).toContain('#EXT-X-TARGETDURATION:7\n');
    });

    it('keeps the sum to the ms; one segment for a short film', () => {
        const duration = 5432.1234567;
        const sum = extinf(buildAudioRelayHlsPlaylist(duration, 6)).reduce(
            (total, value) => total + value,
            0
        );
        expect(Math.abs(sum - duration)).toBeLessThan(0.001);
        expect(hlsSegmentCount(36, 6)).toBe(6);
        expect(extinf(buildAudioRelayHlsPlaylist(3, 6))).toEqual([3]);
        expect(buildAudioRelayHlsPlaylist(0.4, 6)).toContain(
            '#EXT-X-TARGETDURATION:1\n'
        );
    });
});

describe('buildAudioRelayHlsArgs', () => {
    const source = {
        url: 'http://provider.test/movie/1.mkv',
        userAgent: 'Agent',
        referer: 'http://provider.test/',
    };
    const after = (args: string[], name: string) =>
        args[args.indexOf(name) + 1];

    it('reads like the relay, seeks to a keyframe, writes fragments', () => {
        const args = buildAudioRelayHlsArgs(source, 30, 6);
        const input = args.indexOf('-i');
        expect(after(args, '-i')).toBe(source.url);
        expect(after(args, '-user_agent')).toBe('Agent');
        expect(args.indexOf('-reconnect')).toBeLessThan(input);
        expect(Number(after(args, '-ss'))).toBe(30);
        for (const name of ['-ss', '-noaccurate_seek', '-copyts']) {
            expect(args.indexOf(name)).toBeLessThan(input);
        }
        expect(after(args, '-c:v')).toBe('copy');
        expect(after(args, '-c:a')).toBe('aac');
        expect(after(args, '-ac')).toBe('2');
        expect(after(args, '-b:a')).toBe('192k');
        expect(after(args, '-output_ts_offset')).toBe(
            String(HLS_TS_OFFSET_SECONDS)
        );
        expect(after(args, '-frag_duration')).toBe('5000000');
        expect(after(args, '-movflags')).toBe(
            'frag_keyframe+empty_moov+default_base_moof+frag_discont'
        );
        expect(args.filter((arg) => arg === '-movflags')).toHaveLength(1);
        expect(args.filter((arg) => arg === '-frag_duration')).toHaveLength(1);
        expect(args.slice(-3)).toEqual(['-f', 'mp4', 'pipe:1']);
    });

    it('does not seek from the start; 2 s segments get 1 s fragments', () => {
        const args = buildAudioRelayHlsArgs({ url: source.url }, 0, 6);
        expect(args).not.toContain('-ss');
        expect(args).not.toContain('-user_agent');
        const short = buildAudioRelayHlsArgs(source, 0, 2);
        expect(after(short, '-frag_duration')).toBe('1000000');
    });
});

/** A fragment named after its start, as the cutter sees it from ffmpeg. */
function fragment(start: number, end: number, sync = true) {
    return {
        time: {
            start: start + HLS_TS_OFFSET_SECONDS,
            duration: end - start,
            sync,
        },
        bytes: Buffer.from(`[${start}]`),
    };
}

/** The test film's fragments: keyframes, plus a cut every 5 s at most. */
const STARTS = [0, 2.5, 7, 9.5, 14.5, 16, 21, 22, 27, 30, 35, 37];
const NOT_KEYS = [14.5, 27, 35];
const FRAGMENTS = STARTS.map((start, at) =>
    fragment(start, STARTS[at + 1] ?? 40, !NOT_KEYS.includes(start))
);

function cut(first: number, from: number, count = 7) {
    const cutter = new HlsSegmentCutter(count, 6, first);
    const done: HlsSegment[] = [];
    for (const item of FRAGMENTS.filter(
        (candidate) => candidate.time.start >= from + HLS_TS_OFFSET_SECONDS
    )) {
        done.push(...cutter.push(item.time, item.bytes));
    }
    const beforeEnd = done.length;
    const ended = cutter.reachedEnd(40);
    done.push(...cutter.finishAll());
    const shown = done.map((segment) => ({
        k: segment.k,
        head: segment.head.toString(),
        body: segment.body.toString(),
    }));
    return { cutter, shown, beforeEnd, ended };
}

describe('HlsSegmentCutter', () => {
    it('cuts on the absolute grid: a body, a head from the keyframe', () => {
        const { shown, beforeEnd, ended, cutter } = cut(0, 0);
        expect(shown).toEqual([
            { k: 0, head: '', body: '[0][2.5]' },
            { k: 1, head: '[2.5]', body: '[7][9.5]' },
            { k: 2, head: '[9.5]', body: '[14.5][16]' },
            { k: 3, head: '[16]', body: '[21][22]' },
            { k: 4, head: '[22]', body: '[27]' },
            { k: 5, head: '', body: '[30][35]' },
            { k: 6, head: '[30][35]', body: '[37]' },
        ]);
        // The last segment stays open until the source ends.
        expect(beforeEnd).toBe(6);
        expect(ended).toBe(true);
        expect(cutter.cursor).toBe(7);
    });

    it('gives the same segments to a run that starts at a seek', () => {
        const whole = cut(0, 0).shown;
        expect(cut(5, 30).shown).toEqual(whole.slice(5));
        // A seek to 6 s starts on the keyframe at 2.5 s.
        expect(cut(1, 2.5).shown).toEqual(whole.slice(1));
        expect(cut(3, 16).shown).toEqual(whole.slice(3));
    });

    it('gives a run landing past its seek its first segment from there', () => {
        const { shown } = cut(2, 16);
        expect(shown[0]).toEqual({ k: 2, head: '', body: '[16]' });
        expect(shown.slice(1)).toEqual(cut(0, 0).shown.slice(3));
    });

    it('does not say a run cut in the middle reached the end', () => {
        const cutter = new HlsSegmentCutter(7, 6, 0);
        expect(cutter.reachedEnd(40)).toBe(false);
        for (const item of FRAGMENTS.slice(0, 5)) {
            cutter.push(item.time, item.bytes);
        }
        expect(cutter.reachedEnd(40)).toBe(false);
        expect(cutter.cursor).toBe(2);
    });

    it('closes a segment no fragment starts in with its head alone', () => {
        const cutter = new HlsSegmentCutter(4, 6, 0);
        const first = fragment(0, 2);
        expect(cutter.push(first.time, first.bytes)).toEqual([]);
        const late = fragment(13, 19);
        const done = cutter.push(late.time, late.bytes);
        // 0 ends, 1 has no fragment, 2 is whole as soon as [13] ends at 19.
        expect(done.map((segment) => segment.k)).toEqual([0, 1, 2]);
        expect(done[1].head.toString()).toBe('[0]');
        expect(done[1].body.length).toBe(0);
        expect(hlsSegmentBytes(done[1], false).toString()).toBe('[0]');
    });

    it('never puts a fragment past the last segment in another', () => {
        const cutter = new HlsSegmentCutter(2, 6, 0);
        const done: HlsSegment[] = [];
        const items = [fragment(0, 6), fragment(6, 13), fragment(13, 14)];
        for (const item of items) {
            done.push(...cutter.push(item.time, item.bytes));
        }
        done.push(...cutter.finishAll());
        const shown = done.map((segment) => [segment.k, `${segment.body}`]);
        expect(shown).toEqual([
            [0, '[0]'],
            [1, '[6][13]'],
        ]);
    });
});

describe('hlsSegmentBytes', () => {
    const segment = {
        k: 3,
        head: Buffer.from('head'),
        body: Buffer.from('body'),
    };

    it('sends the head only to a request that does not follow the last', () => {
        expect(hlsSegmentBytes(segment, true).toString()).toBe('headbody');
        expect(hlsSegmentBytes(segment, false).toString()).toBe('body');
    });
});

describe('HlsSegmentStore', () => {
    const segment = (k: number): HlsSegment => ({
        k,
        head: Buffer.alloc(10),
        body: Buffer.alloc(20),
    });

    it('drops the segments behind the last request first, oldest first', () => {
        const store = new HlsSegmentStore(100);
        for (const k of [0, 1, 2, 3]) store.put(segment(k), k, k + 4);
        expect(store.get(0)).toBeUndefined();
        for (const k of [1, 2, 3]) expect(store.get(k)).toBeDefined();
    });

    it('then the furthest ahead, never the ones in the window', () => {
        const store = new HlsSegmentStore(100);
        for (const k of [9, 8, 7, 6]) store.put(segment(k), 0, 4);
        expect(store.get(9)).toBeUndefined();
        expect(store.get(6)).toBeDefined();
        const tight = new HlsSegmentStore(10);
        tight.put(segment(1), 1, 2);
        tight.put(segment(2), 1, 2);
        expect(tight.get(1)).toBeDefined();
        expect(tight.get(2)).toBeDefined();
    });

    it('counts a segment made twice once', () => {
        const store = new HlsSegmentStore(60);
        store.put(segment(1), 1, 1);
        store.put(segment(1), 1, 1);
        store.put(segment(2), 2, 2);
        expect(store.get(1)).toBeDefined();
        expect(store.get(2)).toBeDefined();
    });
});
