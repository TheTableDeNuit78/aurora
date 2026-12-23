/**
 * The pure side of the TV's HLS relay (C275 b): ffmpeg's command line, the
 * playlist, the reading of the fragmented MP4 that ffmpeg writes, and its
 * cutting into the playlist's segments. No process and no HTTP here: the
 * server is `audio-relay-hls.ts`.
 *
 * ffmpeg writes `ftyp`, `moov`, then one `moof` + `mdat` pair per fragment.
 * For each fragment the cutting needs where it starts on the film's timeline,
 * how long it lasts and whether its first picture decodes alone: the decode
 * time of `tfdt`, the sample durations of `trun` (or their defaults in `tfhd`,
 * then `trex`), and the first sample's flags.
 */
import { type AudioRelaySource, buildAudioRelayArgs } from './audio-relay-args';

/**
 * ffmpeg's timestamps are shifted by this much (`-output_ts_offset`): without
 * it the first picture's decode time (B-frames) and the first AAC packet (its
 * priming) are negative, and `tfdt` is unsigned. Taken off when cutting; a
 * receiver lines its timeline up on the first segment it reads, as it does
 * for the transport streams that never start at 0.
 */
export const HLS_TS_OFFSET_SECONDS = 10;

const EPSILON = 0.001;
/** Far above a fragment of a few seconds; a wrong size stops the run. */
const MAX_BOX_BYTES = 512 * 1024 * 1024;
/** ISO 14496-12 sample flags: `sample_is_non_sync_sample`. */
export const NON_SYNC_SAMPLE = 0x10000;
/** Fragments kept to rebuild a segment's head: 64 × 5 s at most. */
const MAX_HEAD_FRAGMENTS = 64;

const words = (line: string): string[] => line.split(' ');

/**
 * One run, from the keyframe at or before `seekSeconds` (`-noaccurate_seek`)
 * to the end. The relay's own input and tracks (`buildAudioRelayArgs`: the
 * source's headers, the reconnection, `-ss` before `-i`, the picture copied,
 * the sound in AAC stereo), with its own MP4 writing replaced.
 * `-copyts -start_at_zero` keep the source's own times from 0, so
 * every run has the same timeline; `frag_discont` makes the first `tfdt` that
 * time instead of 0. A fragment starts at each keyframe and at least every
 * `segment - 1` s, so that every segment has a fragment starting in it (a long
 * group of pictures, a film without a picture). The same `moov` whatever the
 * start: no edit list, a fixed timescale, no metadata, bit-exact writing.
 * The picture is copied, never re-encoded: its quality stays, and the PC
 * Hugo plays on is barely loaded.
 */
export function buildAudioRelayHlsArgs(
    source: AudioRelaySource,
    seekSeconds: number,
    segmentSeconds: number
): string[] {
    const relay = buildAudioRelayArgs(source, seekSeconds);
    const input = relay.findIndex(
        (arg, at) => arg === '-i' && relay[at + 1] === source.url
    );
    const tracksEnd = relay.indexOf('-dn', input) + 1;
    const fragment = Math.max(segmentSeconds / 2, segmentSeconds - 1);
    return [
        ...relay.slice(0, input),
        ...words('-noaccurate_seek -copyts -start_at_zero'),
        ...relay.slice(input, tracksEnd),
        ...words('-flags:a +bitexact -map_metadata -1 -fflags +bitexact'),
        ...words('-avoid_negative_ts disabled -use_editlist 0'),
        ...words(`-output_ts_offset ${HLS_TS_OFFSET_SECONDS}`),
        ...words('-video_track_timescale 90000'),
        ...words(`-frag_duration ${Math.round(fragment * 1_000_000)}`),
        '-movflags',
        'frag_keyframe+empty_moov+default_base_moof+frag_discont',
        ...words('-f mp4 pipe:1'),
    ];
}

/** A sliver of a last segment could hold no fragment: it joins the previous. */
export function hlsSegmentCount(
    durationSeconds: number,
    segmentSeconds: number
): number {
    const count = Math.max(
        1,
        Math.ceil(durationSeconds / segmentSeconds - 1e-9)
    );
    const last = durationSeconds - (count - 1) * segmentSeconds;
    return count > 1 && last < 0.5 ? count - 1 : count;
}

/** The whole film from the first request: its length, native seeks. */
export function buildAudioRelayHlsPlaylist(
    durationSeconds: number,
    segmentSeconds: number
): string {
    const count = hlsSegmentCount(durationSeconds, segmentSeconds);
    const last = durationSeconds - (count - 1) * segmentSeconds;
    const longest = count > 1 ? Math.max(segmentSeconds, last) : last;
    const lines = [
        '#EXTM3U',
        '#EXT-X-VERSION:7',
        `#EXT-X-TARGETDURATION:${Math.max(1, Math.ceil(longest - 1e-9))}`,
        '#EXT-X-MEDIA-SEQUENCE:0',
        '#EXT-X-PLAYLIST-TYPE:VOD',
        '#EXT-X-INDEPENDENT-SEGMENTS',
        '#EXT-X-MAP:URI="init.mp4"',
    ];
    for (let k = 0; k < count; k++) {
        const length = k < count - 1 ? segmentSeconds : last;
        lines.push(`#EXTINF:${length.toFixed(6)},`, `${k}.m4s`);
    }
    lines.push('#EXT-X-ENDLIST', '');
    return lines.join('\n');
}

export interface Mp4Box {
    readonly type: string;
    readonly bytes: Buffer;
}

export interface Mp4Track {
    readonly id: number;
    /** `vide` for the picture, `soun` for the sound. */
    readonly handler: string;
    readonly timescale: number;
    readonly defaultDuration: number;
    readonly defaultFlags: number;
}

export interface Mp4Tracks {
    /** The picture's track, or the first one in a film without a picture. */
    readonly main: number;
    readonly byId: ReadonlyMap<number, Mp4Track>;
}

/** One fragment of the main track, in seconds of its decode timeline. */
export interface Mp4FragmentTime {
    readonly start: number;
    readonly duration: number;
    /** Its first sample is a sync sample: a keyframe, or any AAC frame. */
    readonly sync: boolean;
}

export function readUint64(buffer: Buffer, at: number): number {
    return buffer.readUInt32BE(at) * 2 ** 32 + buffer.readUInt32BE(at + 4);
}

/** The size of the box at `at`, or null while its header is incomplete. */
function boxSize(buffer: Buffer, at: number): number | null {
    if (buffer.length - at < 8) return null;
    const size = buffer.readUInt32BE(at);
    const header = size === 1 ? 16 : 8;
    if (buffer.length - at < header) return null;
    const real = size === 1 ? readUint64(buffer, at + 8) : size;
    // 0 (up to the end of the file) has no end on a pipe.
    if (real < header || real > MAX_BOX_BYTES) {
        throw new Error(`Bad MP4 box size ${real}`);
    }
    return real;
}

/**
 * Cuts ffmpeg's stdout into whole top-level boxes. The chunks are joined only
 * once the box under way is complete: a fragment of many chunks is copied once.
 */
export class Mp4BoxSplitter {
    private chunks: Buffer[] = [];
    private length = 0;
    private needed = 8;

    push(chunk: Buffer): Mp4Box[] {
        this.chunks.push(chunk);
        this.length += chunk.length;
        if (this.length < this.needed) return [];
        const data = Buffer.concat(this.chunks, this.length);
        const boxes: Mp4Box[] = [];
        let at = 0;
        let size = boxSize(data, at);
        while (size !== null && data.length - at >= size) {
            const bytes = data.subarray(at, at + size);
            boxes.push({ type: bytes.toString('latin1', 4, 8), bytes });
            at += size;
            size = boxSize(data, at);
        }
        this.chunks = at < data.length ? [data.subarray(at)] : [];
        this.length = data.length - at;
        this.needed = size ?? 8;
        return boxes;
    }

    /** What came and is no whole box yet, or no box at all. */
    rest(): Buffer {
        return Buffer.concat(this.chunks, this.length);
    }
}

export interface BoxSpan {
    readonly type: string;
    /** The first byte after the box's header. */
    readonly start: number;
    readonly end: number;
}

export function span(buffer: Buffer, at: number, size: number): BoxSpan {
    return {
        type: buffer.toString('latin1', at + 4, at + 8),
        start: at + (buffer.readUInt32BE(at) === 1 ? 16 : 8),
        end: at + size,
    };
}

/** A box cut short throws: the caller reads it as no answer. */
export function children(buffer: Buffer, parent: BoxSpan): BoxSpan[] {
    const inside = buffer.subarray(0, parent.end);
    const spans: BoxSpan[] = [];
    for (let at = parent.start; at < parent.end;) {
        const size = boxSize(inside, at);
        if (size === null || at + size > parent.end) {
            throw new Error('MP4 box cut short');
        }
        spans.push(span(buffer, at, size));
        at += size;
    }
    return spans;
}

export const child = (
    buffer: Buffer,
    parent: BoxSpan | undefined,
    type: string
) => parent && children(buffer, parent).find((box) => box.type === type);

/** Version 1 boxes carry 64-bit creation and modification times. */
export function afterTimes(buffer: Buffer, box: BoxSpan): number {
    return box.start + (buffer[box.start] === 1 ? 20 : 12);
}

/** The tracks of a `moov`, or null when it lists none that can be read. */
export function parseTracks(moov: Buffer): Mp4Tracks | null {
    try {
        const root = span(moov, 0, moov.length);
        const trexes = children(moov, child(moov, root, 'mvex') ?? root);
        const tracks = new Map<number, Mp4Track>();
        for (const trak of children(moov, root)) {
            // `mvhd` holds fields, not boxes: only a `trak` is opened.
            if (trak.type !== 'trak') continue;
            const mdia = child(moov, trak, 'mdia');
            const tkhd = child(moov, trak, 'tkhd');
            const mdhd = child(moov, mdia, 'mdhd');
            const hdlr = child(moov, mdia, 'hdlr');
            if (!tkhd || !mdhd || !hdlr) continue;
            const id = moov.readUInt32BE(afterTimes(moov, tkhd));
            const timescale = moov.readUInt32BE(afterTimes(moov, mdhd));
            const trex = trexes.find(
                (box) =>
                    box.type === 'trex' &&
                    moov.readUInt32BE(box.start + 4) === id
            );
            // hdlr: version and flags, pre_defined, then handler_type.
            const handler = hdlr.start + 8;
            if (!timescale) continue;
            tracks.set(id, {
                id,
                handler: moov.toString('latin1', handler, handler + 4),
                timescale,
                defaultDuration: trex ? moov.readUInt32BE(trex.start + 12) : 0,
                defaultFlags: trex ? moov.readUInt32BE(trex.start + 20) : 0,
            });
        }
        const all = [...tracks.values()];
        const main = all.find((track) => track.handler === 'vide') ?? all[0];
        return main ? { main: main.id, byId: tracks } : null;
    } catch {
        return null;
    }
}

/** `total`: the sum of the samples' own durations, when the run lists them. */
function readTrun(moof: Buffer, trun: BoxSpan) {
    const flags = moof.readUInt32BE(trun.start) & 0xffffff;
    const count = moof.readUInt32BE(trun.start + 4);
    // After data_offset (0x1) and first_sample_flags (0x4), when present.
    let at = trun.start + 8 + (flags & 0x1 ? 4 : 0);
    const first = flags & 0x4 ? moof.readUInt32BE(at) : null;
    if (flags & 0x4) at += 4;
    const fields = [0x100, 0x200, 0x400, 0x800].filter((f) => flags & f);
    const stride = fields.length * 4;
    if (at + count * stride > trun.end) throw new Error('trun cut short');
    let total = 0;
    for (let sample = 0; flags & 0x100 && sample < count; sample++) {
        total += moof.readUInt32BE(at + sample * stride);
    }
    const perSample =
        count > 0 && flags & 0x400
            ? moof.readUInt32BE(at + fields.indexOf(0x400) * 4)
            : null;
    const offset = at + fields.indexOf(0x800) * 4;
    const shown = count > 0 && flags & 0x800;
    return {
        count,
        total: flags & 0x100 ? total : null,
        firstFlags: first ?? perSample,
        /** Ticks between its first sample's decoding and its showing. */
        firstOffset: !shown
            ? 0
            : moof[trun.start] === 0
              ? moof.readUInt32BE(offset)
              : moof.readInt32BE(offset),
    };
}

export function readTraf(moof: Buffer, traf: BoxSpan) {
    const tfhd = child(moof, traf, 'tfhd');
    const tfdt = child(moof, traf, 'tfdt');
    if (!tfhd) return null;
    const flags = moof.readUInt32BE(tfhd.start) & 0xffffff;
    // After base_data_offset (0x1) and sample_description_index (0x2).
    const at = tfhd.start + 8 + (flags & 0x1 ? 8 : 0) + (flags & 0x2 ? 4 : 0);
    const afterDuration = at + (flags & 0x8 ? 4 : 0) + (flags & 0x10 ? 4 : 0);
    let decodeTime: number | null = null;
    if (tfdt) {
        decodeTime =
            moof[tfdt.start] === 1
                ? readUint64(moof, tfdt.start + 4)
                : moof.readUInt32BE(tfdt.start + 4);
    }
    return {
        track: moof.readUInt32BE(tfhd.start + 4),
        decodeTime,
        defaultDuration: flags & 0x8 ? moof.readUInt32BE(at) : null,
        defaultFlags: flags & 0x20 ? moof.readUInt32BE(afterDuration) : null,
        runs: children(moof, traf)
            .filter((box) => box.type === 'trun')
            .map((trun) => readTrun(moof, trun)),
    };
}

type TrackFragment = NonNullable<ReturnType<typeof readTraf>>;

/**
 * Where a `moof` starts, how long it lasts and whether it starts on a sync
 * sample, for the main track (or for its first track when the main one has
 * no sample in it, as at the very end of a film whose sound outlasts the
 * picture). Null when the fragment cannot be read.
 */
export function parseFragmentTime(
    moof: Buffer,
    tracks: Mp4Tracks
): Mp4FragmentTime | null {
    try {
        const trafs = children(moof, span(moof, 0, moof.length))
            .filter((box) => box.type === 'traf')
            .map((traf) => readTraf(moof, traf))
            .filter((traf): traf is TrackFragment => traf !== null);
        // The picture's own times; with no picture, the first track's.
        const traf =
            trafs.find((candidate) => candidate.track === tracks.main) ??
            trafs[0];
        const track = traf ? tracks.byId.get(traf.track) : undefined;
        if (!traf || !track || traf.decodeTime === null) return null;
        const sampleDuration = traf.defaultDuration ?? track.defaultDuration;
        const ticks = traf.runs.reduce(
            (sum, run) => sum + (run.total ?? run.count * sampleDuration),
            0
        );
        const first = traf.runs[0]?.firstFlags ?? traf.defaultFlags;
        const flags = first ?? track.defaultFlags;
        return {
            start: traf.decodeTime / track.timescale,
            duration: ticks / track.timescale,
            sync: (flags & NON_SYNC_SAMPLE) === 0,
        };
    } catch {
        return null;
    }
}

export interface HlsSegment {
    readonly k: number;
    /** From the keyframe at or before the segment's start, up to `body`. */
    readonly head: Buffer;
    /** The fragments whose decode time starts in the segment. */
    readonly body: Buffer;
}

/**
 * What the receiver gets: the body alone right after the segment before it
 * (each fragment then reaches it once, as a receiver appending in MSE
 * "sequence" mode needs), the head with it otherwise (the first segment, a
 * seek), so that it decodes alone and covers its whole span.
 */
export function hlsSegmentBytes(segment: HlsSegment, alone: boolean): Buffer {
    return alone || segment.body.length === 0
        ? Buffer.concat([segment.head, segment.body])
        : segment.body;
}

interface OpenSegment {
    readonly k: number;
    readonly head: Buffer[];
    readonly body: Buffer[];
}

/**
 * Cuts one run's fragments, in order, into the playlist's segments. A run
 * starts on the keyframe at or before its seek, so every segment from that
 * keyframe on comes whole. A demuxer that lands past the seek (a transport
 * stream seeks by bytes) gives the run's first segment from there.
 */
export class HlsSegmentCutter {
    /** The lowest segment this run has yet to finish. */
    cursor: number;
    private started = false;
    private lastEnd = -Infinity;
    private sinceKey: Buffer[] = [];
    private open: OpenSegment | null = null;

    constructor(
        private readonly count: number,
        private readonly seconds: number,
        private readonly first: number
    ) {
        this.cursor = first;
    }

    /** Read to the end of the source, not stopped by a cut in the middle. */
    reachedEnd(durationSeconds: number): boolean {
        const last = this.open?.k === this.count - 1;
        const near = this.lastEnd >= durationSeconds - this.seconds;
        return this.started && (last || near);
    }

    /** Takes the next fragment; gives back the segments it finished. */
    push(time: Mp4FragmentTime, bytes: Buffer): HlsSegment[] {
        const seconds = this.seconds;
        const start = time.start - HLS_TS_OFFSET_SECONDS;
        const end = start + time.duration;
        if (!this.started) {
            this.started = true;
            const whole = Math.max(0, Math.ceil((start - EPSILON) / seconds));
            this.cursor = Math.min(this.first, whole);
        }
        const done: HlsSegment[] = [];
        const k = Math.min(
            this.count - 1,
            Math.max(0, Math.floor((start + EPSILON) / seconds))
        );
        if (this.open && this.open.k < k) done.push(this.close(this.open));
        if (!this.open && k >= this.cursor) {
            // Segments no fragment starts in: only with a gap in the times.
            for (let skipped = this.cursor; skipped < k; skipped++) {
                const before = [...this.sinceKey];
                done.push(this.close({ k: skipped, head: before, body: [] }));
            }
            // A keyframe right on the segment's start needs no head.
            const onTime =
                time.sync && Math.abs(start - k * seconds) <= EPSILON;
            const head = onTime ? [] : [...this.sinceKey];
            this.open = { k, head, body: [] };
        }
        if (time.sync) this.sinceKey = [];
        this.sinceKey.push(bytes);
        if (this.sinceKey.length > MAX_HEAD_FRAGMENTS) this.sinceKey.shift();
        if (this.open?.k === k) this.open.body.push(bytes);
        this.lastEnd = Math.max(this.lastEnd, end);
        // Fragments follow each other: the next one starts at `end`.
        const last = k === this.count - 1;
        if (this.open && !last && end >= (k + 1) * seconds - EPSILON) {
            done.push(this.close(this.open));
        }
        return done;
    }

    /** At the end of the source, the segment still open is whole. */
    finishAll(): HlsSegment[] {
        return this.open ? [this.close(this.open)] : [];
    }

    private close(open: OpenSegment): HlsSegment {
        if (this.open === open) this.open = null;
        this.cursor = open.k + 1;
        return {
            k: open.k,
            head: Buffer.concat(open.head),
            body: Buffer.concat(open.body),
        };
    }
}

/** A film's segments, within a memory budget. */
export class HlsSegmentStore {
    private readonly segments = new Map<number, HlsSegment>();
    private bytes = 0;

    constructor(private readonly maxBytes: number) {}

    get(k: number): HlsSegment | undefined {
        return this.segments.get(k);
    }

    /**
     * Keeps `segment`, then drops what goes over the budget: those before
     * `from` (the last request) first, the furthest back first, then those
     * past `to`, the furthest ahead first.
     */
    put(segment: HlsSegment, from: number, to: number): void {
        this.drop(segment.k);
        this.segments.set(segment.k, segment);
        this.bytes += segment.head.length + segment.body.length;
        const keys = [...this.segments.keys()].sort((a, b) => a - b);
        const behind = keys.filter((k) => k < from);
        const beyond = keys.filter((k) => k > to).reverse();
        for (const k of [...behind, ...beyond]) {
            if (this.bytes <= this.maxBytes) return;
            this.drop(k);
        }
    }

    private drop(k: number): void {
        const old = this.segments.get(k);
        if (!old) return;
        this.segments.delete(k);
        this.bytes -= old.head.length + old.body.length;
    }
}
