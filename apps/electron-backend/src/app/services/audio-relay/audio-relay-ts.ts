/**
 * The film as MPEG-TS with a length and byte ranges, for a DLNA TV — Hugo's
 * Edenwood « TV Chambre » (MarsMedia/3.0.0, VIDAA).
 *
 * Hugo, 1 Dec. 2026 at 15:47: « Le bouton de la télécommande pour skipper
 * un peu plus loin ne marche pas […] quand je fais 30 secondes, plus loin
 * […] il repart de zéro, mais le film est avancé de 30 secondes ». The
 * relay's MP4 has no length: the TV could not jump in it (a Seek froze the
 * picture), so a jump was a new stream, and its clock began at 0 again.
 *
 * Tried on that TV on 1 Dec. 2026 (`notes/fenetre-1-1dec/tele-cast/`,
 * `sonde-1601-ts.txt`): announced with a length (`Content-Length`,
 * `res@size`), `Accept-Ranges: bytes` and `DLNA.ORG_OP=11`, the TV jumps by
 * asking `Range: bytes=X-`. Byte X is second X / size × length: ffmpeg
 * starts there and shifts its clock, so the TV reads the film's own time
 * (a Seek to 0:05:00 played 0:05:04; Pause and Play held, no step back).
 * MPEG-TS because a reader can start at any byte (it finds the next
 * packet); an MP4 cut anywhere cannot be read.
 */

export const DLNA_TS_FEATURES =
    'DLNA.ORG_OP=11;DLNA.ORG_CI=1;DLNA.ORG_FLAGS=01700000000000000000000000000000';

/** The path after the token: `/audio-relay/<token>/film.ts`. */
export const RELAY_TS_PATH = 'film.ts';

export interface RelayTsPlan {
    readonly durationSeconds: number;
    /** The length announced to the TV; the stream never goes beyond it. */
    readonly sizeBytes: number;
}

/** Pictures an MPEG-TS carries as they are. */
const TS_VIDEO = new Set(['h264', 'hevc', 'mpeg2video']);

/**
 * The most the TS adds to the source, in kb/s: its sound in AAC 192k
 * (counted whole, as if the source had none), and the last packet of each
 * picture and each sound frame, filled only in part — about 200 bytes each
 * at worst, for 60 pictures and 47 sound frames a second: 171 kb/s — on top
 * of the 4-byte header of each 188-byte packet (2.1 %, counted as 5 %).
 */
const SOUND_KBPS = 192;
const PACKETS_KBPS = 176;
const HEADER_SHARE = 1.05;

/**
 * The length announced for the film, from its average bit rate. It must
 * never be short — the stream is cut at it, and the film's end would be
 * lost — so it counts the most the TS can add. A 10-minute 159 kb/s film
 * came out 1.43 times its size as TS (`tele-cast/taille-ts.cjs`, 16:13):
 * this announces 3.5 times; a 4000 kb/s film, 1.15 times.
 */
export function relayTsPlan(details: {
    readonly durationSeconds: number | null;
    readonly bitRateKbps: number | null;
    readonly video: string | null;
}): RelayTsPlan | null {
    const { durationSeconds, bitRateKbps, video } = details;
    if (!durationSeconds || !(durationSeconds > 0)) return null;
    if (!bitRateKbps || !(bitRateKbps > 0)) return null;
    if (!video || !TS_VIDEO.has(video)) return null;
    const kbps = (bitRateKbps + SOUND_KBPS + PACKETS_KBPS) * HEADER_SHARE;
    return {
        durationSeconds,
        // kb/s × 125 = bytes per second.
        sizeBytes: Math.ceil(durationSeconds * kbps * 125),
    };
}

export interface RelayTsSlice {
    readonly first: number;
    readonly last: number;
    /** A `Range` was asked: the answer is 206 with its `Content-Range`. */
    readonly partial: boolean;
}

/**
 * The bytes a request asks for: `bytes=X-`, `bytes=X-Y` or `bytes=-N`;
 * the whole film without a `Range`. Null when it starts past the end (416).
 */
export function relayTsSlice(
    range: string | undefined,
    size: number
): RelayTsSlice | null {
    if (!range) return { first: 0, last: size - 1, partial: false };
    const match = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
    if (!match || (match[1] === '' && match[2] === '')) {
        // Not a range this relay knows: the whole film, as RFC 9110 allows.
        return { first: 0, last: size - 1, partial: false };
    }
    if (match[1] === '') {
        const suffix = Number(match[2]);
        if (suffix <= 0) return null;
        return { first: Math.max(0, size - suffix), last: size - 1, partial: true };
    }
    const first = Number(match[1]);
    if (first >= size) return null;
    const last = match[2] === '' ? size - 1 : Math.min(Number(match[2]), size - 1);
    if (last < first) return null;
    return { first, last, partial: true };
}

/** The film's second at that byte; never the very end, ffmpeg needs some. */
export function relayTsSecond(byte: number, plan: RelayTsPlan): number {
    const second = (byte / plan.sizeBytes) * plan.durationSeconds;
    return Math.max(0, Math.min(second, plan.durationSeconds - 1));
}

export function relayTsHeaders(
    slice: RelayTsSlice,
    plan: RelayTsPlan
): Record<string, string> {
    return {
        'Content-Type': 'video/mpeg',
        'Cache-Control': 'no-store',
        'Accept-Ranges': 'bytes',
        'Content-Length': String(slice.last - slice.first + 1),
        ...(slice.partial
            ? {
                  'Content-Range': `bytes ${slice.first}-${slice.last}/${plan.sizeBytes}`,
              }
            : {}),
        'transferMode.dlna.org': 'Streaming',
        'contentFeatures.dlna.org': DLNA_TS_FEATURES,
    };
}

/**
 * Empty TS packets (PID 0x1FFF, which every reader skips), sent after the
 * film up to the announced length. Tried on the Edenwood on 1 Dec. 2026 at
 * 16:19 (`tele-cast/sonde-1619-*.txt`), a resume at 9:00 of a 10-minute film:
 * filled, it stopped at 9:59 a second later; cut short instead, it went back
 * to 9:49, played those 10 seconds again, then stopped.
 */
let padding: Buffer | null = null;
export function relayTsPadding(): Buffer {
    if (!padding) {
        const packet = Buffer.alloc(188, 0xff);
        packet.set([0x47, 0x1f, 0xff, 0x10]);
        padding = Buffer.concat(Array.from({ length: 1024 }, () => packet));
    }
    return padding;
}
