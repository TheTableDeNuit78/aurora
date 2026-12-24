/**
 * The pure side of a jump inside what the relay already converted
 * (5-LECTEUR-GESTES-F5): reading ffmpeg's fragmented MP4 as it comes, and
 * writing the header the SAME run would have had, started later. No process
 * and no HTTP here: they are `audio-relay-kept.ts`'s.
 *
 * What `-ss N` writes (`audio-relay-args.ts`): the picture's fragments from
 * the keyframe before N, their clocks (`tfdt`) from 0, and in the header one
 * edit list per track that skips to N — the element's 0 is N. A run started
 * earlier holds the same fragments, their clocks further on: from the
 * keyframe before N, each clock is brought back to 0 and each edit list
 * rewritten to skip to N. The element cannot tell the two apart.
 *
 * 5-REPRISE-RELAYEE-IMAGE-CLE-F3: a run asked from the keyframe before N has
 * the same edit lists, its sound there from that keyframe. Its header is
 * rewritten the same way to start on it, and says which second that is.
 */
import {
    RELAY_START_UNKNOWN,
    relayStartName,
} from '@iptvnator/shared/interfaces';
import {
    afterTimes,
    type BoxSpan,
    child,
    children,
    type Mp4Tracks,
    NON_SYNC_SAMPLE,
    parseTracks,
    readTraf,
    readUint64,
    span,
} from './audio-relay-hls-boxes';

/** The header of a run (`moov`), and where each track's clock stands. */
export interface KeptHeader {
    readonly moov: Buffer;
    readonly tracks: Mp4Tracks;
    /** Ticks per second of the edit lists' own durations (`mvhd`). */
    readonly movieTimescale: number;
    /**
     * Per track, the seconds to add to its own clock to have the element's:
     * below 0, its edit list skips that much; above, it starts that late.
     */
    readonly shifts: ReadonlyMap<number, number>;
}

/** One fragment: each track's first and next tick, the picture's place. */
export interface KeptFragment {
    /** Per track in it: its first decode tick, and the one after its last. */
    readonly ticks: ReadonlyMap<number, { from: number; to: number }>;
    /** Null when the main track has nothing in it (the film's very end). */
    readonly main: {
        /** The element's seconds: its first picture shown, its decode end. */
        readonly start: number;
        readonly end: number;
        /** Its first picture is a keyframe: a jump may start on it. */
        readonly sync: boolean;
    } | null;
}

/** The seconds a track's edit list adds to its clock; null: not read. */
function editShift(
    moov: Buffer,
    trak: BoxSpan,
    timescale: number,
    movieTimescale: number
): number | null {
    const elst = child(moov, child(moov, trak, 'edts'), 'elst');
    if (!elst) return 0;
    const long = moov[elst.start] === 1;
    const count = moov.readUInt32BE(elst.start + 4);
    let late = 0;
    for (let i = 0; i < count; i++) {
        const at = elst.start + 8 + i * (long ? 20 : 12);
        const time = long
            ? Number(moov.readBigInt64BE(at + 8))
            : moov.readInt32BE(at + 4);
        if (time >= 0) {
            // What follows the first part played is not ffmpeg's writing.
            return i === count - 1 ? late - time / timescale : null;
        }
        late +=
            (long ? readUint64(moov, at) : moov.readUInt32BE(at)) /
            movieTimescale;
    }
    return null;
}

/** Null: a header not read whole — nothing of this run is served twice. */
export function readKeptHeader(moov: Buffer): KeptHeader | null {
    const tracks = parseTracks(moov);
    if (!tracks) return null;
    try {
        const root = span(moov, 0, moov.length);
        const mvhd = child(moov, root, 'mvhd');
        if (!mvhd) return null;
        const movieTimescale = moov.readUInt32BE(afterTimes(moov, mvhd));
        if (!movieTimescale) return null;
        const shifts = new Map<number, number>();
        for (const trak of children(moov, root)) {
            if (trak.type !== 'trak') continue;
            const track = tracks.byId.get(trackId(moov, trak));
            if (!track) return null;
            const shift = editShift(
                moov,
                trak,
                track.timescale,
                movieTimescale
            );
            if (shift === null) return null;
            shifts.set(track.id, shift);
        }
        return { moov, tracks, movieTimescale, shifts };
    } catch {
        return null;
    }
}

function trackId(moov: Buffer, trak: BoxSpan): number {
    const tkhd = child(moov, trak, 'tkhd');
    return tkhd ? moov.readUInt32BE(afterTimes(moov, tkhd)) : 0;
}

/** Null: a fragment that cannot be read. */
export function readKeptFragment(
    moof: Buffer,
    header: KeptHeader
): KeptFragment | null {
    try {
        const ticks = new Map<number, { from: number; to: number }>();
        let main: KeptFragment['main'] = null;
        for (const box of children(moof, span(moof, 0, moof.length))) {
            if (box.type !== 'traf') continue;
            const traf = readTraf(moof, box);
            const track = traf && header.tracks.byId.get(traf.track);
            if (!traf || !track || traf.decodeTime === null) return null;
            const each = traf.defaultDuration ?? track.defaultDuration;
            const from = traf.decodeTime;
            const to = traf.runs.reduce(
                (at, run) => at + (run.total ?? run.count * each),
                from
            );
            ticks.set(track.id, { from, to });
            const [first] = traf.runs;
            if (track.id !== header.tracks.main || !first?.count) continue;
            const flags =
                first.firstFlags ?? traf.defaultFlags ?? track.defaultFlags;
            const shift = header.shifts.get(track.id) ?? 0;
            main = {
                start: (from + first.firstOffset) / track.timescale + shift,
                end: to / track.timescale + shift,
                sync: (flags & NON_SYNC_SAMPLE) === 0,
            };
        }
        return { ticks, main };
    } catch {
        return null;
    }
}

function box(type: string, ...parts: readonly Buffer[]): Buffer {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(8 + parts.reduce((sum, part) => sum + part.length, 0));
    head.write(type, 4, 'latin1');
    return Buffer.concat([head, ...parts]);
}

/**
 * As ffmpeg writes them in a fragmented film: a length of 0, « all of it »,
 * after an empty part when the track starts late.
 */
function editList(
    shift: number,
    timescale: number,
    movieTimescale: number
): Buffer {
    const late = Math.max(0, Math.round(shift * movieTimescale));
    const skipped = Math.max(0, Math.round(-shift * timescale));
    const entries = late > 0 ? [[late, -1]] : [];
    entries.push([0, skipped]);
    const body = Buffer.alloc(8 + entries.length * 12);
    body.writeUInt32BE(entries.length, 4);
    entries.forEach(([length, time], i) => {
        body.writeUInt32BE(length, 8 + i * 12);
        body.writeInt32BE(time, 12 + i * 12);
        // media_rate 1.0
        body.writeUInt32BE(0x10000, 16 + i * 12);
    });
    return box('edts', box('elst', body));
}

/**
 * The run's `moov`, its edit lists rewritten: the element's 0 becomes
 * `seconds` (on the run's own element clock), once each track's clock is
 * brought back by its `bases` ticks ({@link rebasedMoof}).
 */
export function restartedMoov(
    header: KeptHeader,
    bases: ReadonlyMap<number, number>,
    seconds: number
): Buffer {
    const { moov, tracks, movieTimescale, shifts } = header;
    const parts: Buffer[] = [];
    const root = span(moov, 0, moov.length);
    let at = root.start;
    for (const top of children(moov, root)) {
        const track =
            top.type === 'trak' && tracks.byId.get(trackId(moov, top));
        if (track) {
            const inside: Buffer[] = [];
            let from = top.start;
            for (const part of children(moov, top)) {
                if (part.type !== 'edts')
                    inside.push(moov.subarray(from, part.end));
                if (part.type === 'tkhd') {
                    const shift =
                        (shifts.get(track.id) ?? 0) +
                        (bases.get(track.id) ?? 0) / track.timescale -
                        seconds;
                    inside.push(
                        editList(shift, track.timescale, movieTimescale)
                    );
                }
                from = part.end;
            }
            parts.push(box('trak', ...inside));
        } else {
            parts.push(moov.subarray(at, top.end));
        }
        at = top.end;
    }
    return box('moov', ...parts);
}

/**
 * Writes in `moov` the film's second its 0 is, as its picture track's name.
 * False: its ffmpeg was not asked for that name, or it has no picture.
 */
export function sayStart(moov: Buffer, seconds: number): boolean {
    const at = moov.indexOf(RELAY_START_UNKNOWN, 0, 'latin1');
    if (at < 0) return false;
    moov.write(relayStartName(seconds), at, 'latin1');
    return true;
}

/** A copy of `moof`, each track's clock brought back by its base. */
export function rebasedMoof(
    moof: Buffer,
    bases: ReadonlyMap<number, number>
): Buffer {
    const copy = Buffer.from(moof);
    for (const traf of children(copy, span(copy, 0, copy.length))) {
        if (traf.type !== 'traf') continue;
        const tfhd = child(copy, traf, 'tfhd');
        const tfdt = child(copy, traf, 'tfdt');
        if (!tfhd || !tfdt) continue;
        const base = bases.get(copy.readUInt32BE(tfhd.start + 4)) ?? 0;
        const at = tfdt.start + 4;
        if (copy[tfdt.start] === 1) {
            const ticks = Math.max(0, readUint64(copy, at) - base);
            copy.writeUInt32BE(Math.floor(ticks / 2 ** 32), at);
            copy.writeUInt32BE(ticks % 2 ** 32, at + 4);
        } else {
            copy.writeUInt32BE(Math.max(0, copy.readUInt32BE(at) - base), at);
        }
    }
    return copy;
}
