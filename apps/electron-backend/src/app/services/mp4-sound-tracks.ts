import type { SoundTrack } from '@iptvnator/shared/interfaces';

/** One box of an MP4: `from` its size field, `body` after its header. */
export interface Mp4Box {
    readonly type: string;
    readonly from: number;
    readonly body: number;
    readonly end: number;
}

/**
 * The box whose header starts at `at`; null when the bytes hold no header
 * there. Its end may lie past the bytes read: the caller reads on, or leaves.
 */
export function mp4BoxAt(bytes: Buffer, at: number): Mp4Box | null {
    if (at + 8 > bytes.length) return null;
    const short = bytes.readUInt32BE(at);
    const type = bytes.toString('latin1', at + 4, at + 8);
    if (short !== 1) {
        // 0: up to the end of the file, which only its last box may say.
        return short < 8
            ? null
            : { type, from: at, body: at + 8, end: at + short };
    }
    if (at + 16 > bytes.length) return null;
    const long = Number(bytes.readBigUInt64BE(at + 8));
    return long < 16 ? null : { type, from: at, body: at + 16, end: at + long };
}

/** The boxes inside `parent`, whole ones only. */
function* childrenOf(bytes: Buffer, parent: Mp4Box): Generator<Mp4Box> {
    for (let at = parent.body; ;) {
        const box = mp4BoxAt(bytes, at);
        if (!box || box.end > Math.min(parent.end, bytes.length)) return;
        yield box;
        at = box.end;
    }
}

function childOf(bytes: Buffer, parent: Mp4Box, type: string): Mp4Box | null {
    for (const box of childrenOf(bytes, parent))
        if (box.type === type) return box;
    return null;
}

/**
 * The language of a track: `elng` (« fr-CA ») when there is one, else the
 * three letters of `mdhd`, five bits each; '' when it names none.
 */
function languageOf(bytes: Buffer, media: Mp4Box): string {
    const extended = childOf(bytes, media, 'elng');
    if (extended && extended.end > extended.body + 4)
        return bytes
            .toString('latin1', extended.body + 4, extended.end)
            .split('\0', 1)[0];
    const header = childOf(bytes, media, 'mdhd');
    if (!header) return '';
    // Version 1 writes its two dates and its length on eight bytes each.
    const at = header.body + (bytes[header.body] === 1 ? 32 : 20);
    if (at + 2 > header.end) return '';
    const packed = bytes.readUInt16BE(at);
    const letters = [10, 5, 0]
        .map((shift) => String.fromCharCode(((packed >> shift) & 31) + 0x60))
        .join('');
    return /^[a-z]{3}$/.test(letters) && letters !== 'und' ? letters : '';
}

/**
 * The sound tracks an MP4's index (`moov`, whole, from its first byte)
 * lists: each with its language and its handler's name (« VFF », or the
 * writer's « SoundHandler »). ffmpeg reads them too, but not from a pipe when
 * the index comes after the pictures, as in 62 files of 712 read on Hugo's
 * provider (20 Dec 2026).
 */
export function mp4SoundTracks(bytes: Buffer): SoundTrack[] {
    const index = mp4BoxAt(bytes, 0);
    if (index?.type !== 'moov') return [];
    const tracks: SoundTrack[] = [];
    for (const track of childrenOf(bytes, index)) {
        if (track.type !== 'trak') continue;
        const media = childOf(bytes, track, 'mdia');
        const handler = media && childOf(bytes, media, 'hdlr');
        if (
            !handler ||
            bytes.toString('latin1', handler.body + 8, handler.body + 12) !==
                'soun'
        )
            continue;
        tracks.push({
            language: languageOf(bytes, media),
            title: bytes
                .toString('utf8', handler.body + 24, handler.end)
                .replace(/\0/g, '')
                .trim(),
        });
    }
    return tracks;
}
