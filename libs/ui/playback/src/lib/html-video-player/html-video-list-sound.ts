import type {
    FragmentLoaderConstructor,
    FragmentLoaderContext,
    HlsConfig,
    Loader,
} from 'hls.js';
import { isDroppedSound } from './html-video-live-sound';

/**
 * DEFAUT-CHAINE-SON-AC3-PAR-LA-LISTE-F7: what becomes of a channel's sound when
 * hls.js reads it. AC-3, E-AC-3 and LATM are left out, the picture playing
 * alone — its journal tells of AC-3 only —, and a piece that names E-AC-3 the
 * American way is refused whole.
 */
export interface ListedSound {
    /** It has a sound, and none that plays. */
    readonly mute: boolean;
    /** mpegts.js drops it too: its `.ts` is heard by the relay alone. */
    readonly relayed: boolean;
    /** Not even its picture plays. */
    readonly black: boolean;
    /**
     * DEFAUT-CHAINE-ENTRELACEE-MUETTE-F6: its picture is of an old kind that
     * hls.js and mpegts.js both leave out without a word: a black channel,
     * its sound alone. The relay converts it.
     */
    readonly oldPicture?: true;
}

/** A `.ts` that names no stream in that much, over a second of it, never will. */
const TABLE_WITHIN_BYTES = 1_000_000;

const PACKET = 188;
const SYNC = 0x47;
/** MPEG-1, MPEG-2 and MPEG-4 part 2; then H.264 and HEVC, which play. */
const OLD_PICTURES = [0x01, 0x02, 0x10];
const PLAYED_PICTURES = [0x1b, 0x24];
/** The stream types of a piece's table (ISO/IEC 13818-1, ATSC A/53). */
const PLAYED_SOUNDS = [0x03, 0x04, 0x0f];
/** AAC, wrapped as some broadcasts do: mpegts.js plays it. */
const LATM = 0x11;
const AC3 = 0x81;
const EAC3 = 0x87;
const PRIVATE = 0x06;

/** The sound its table names; null: no table in these bytes. */
export function listedSound(piece: Uint8Array): ListedSound | null {
    /** The programs' table is packet 0's; it tells where the streams' is. */
    let table = 0;
    for (
        let at = firstPacket(piece);
        at >= 0 && at + PACKET <= piece.length;
        at += PACKET
    ) {
        const section = sectionOf(piece.subarray(at, at + PACKET), table);
        if (!section) continue;
        if (table) return soundOf(section);
        table = streamsTable(section);
        if (!table) return null;
    }
    return null;
}

function firstPacket(piece: Uint8Array): number {
    for (let at = 0; at < PACKET; at++)
        if (piece[at] === SYNC && piece[at + PACKET] === SYNC) return at;
    return -1;
}

/** What starts in this packet, when it is one of `pid`. */
function sectionOf(packet: Uint8Array, pid: number): Uint8Array | null {
    const starts = packet[1] & 0x40;
    const carries = packet[3] & 0x10;
    if (packet[0] !== SYNC || !starts || !carries) return null;
    if ((((packet[1] & 0x1f) << 8) | packet[2]) !== pid) return null;
    const payload = 4 + (packet[3] & 0x20 ? 1 + packet[4] : 0);
    return packet.subarray(payload + 1 + (packet[payload] ?? PACKET));
}

function length(section: Uint8Array, at: number): number {
    return ((section[at] & 0x0f) << 8) | section[at + 1];
}

/** Where a section ends, its checksum aside. */
const endOf = (section: Uint8Array): number => length(section, 1) - 1;

/** The first program's, as hls.js reads it; 0: none. */
function streamsTable(section: Uint8Array): number {
    if (section[0] !== 0) return 0;
    for (let at = 8; at + 4 <= endOf(section); at += 4)
        if (section[at] || section[at + 1])
            return ((section[at + 2] & 0x1f) << 8) | section[at + 3];
    return 0;
}

function soundOf(section: Uint8Array): ListedSound | null {
    if (section[0] !== 2) return null;
    const end = endOf(section);
    let dropped = false;
    /** The one mpegts.js takes: the first of those it knows. */
    let first = 0;
    // Longer than its packet, the table may still name one that plays.
    let played = end > section.length;
    let black = false;
    const pictures = { old: false, played: false };
    let at = 12 + length(section, 10);
    while (at + 5 <= Math.min(end, section.length)) {
        const type = section[at];
        const next = at + 5 + length(section, at + 3);
        pictures.old ||= OLD_PICTURES.includes(type);
        pictures.played ||= PLAYED_PICTURES.includes(type);
        played ||= PLAYED_SOUNDS.includes(type);
        black ||= type === EAC3;
        const named = [LATM, AC3, EAC3].includes(type);
        if (named) first ||= type;
        dropped ||=
            named ||
            (type === PRIVATE &&
                isDroppedSound(section.subarray(at + 5, next)));
        at = next;
    }
    const mute = dropped && !played;
    const relayed = mute && first !== LATM;
    if (pictures.old && !pictures.played)
        return { mute, relayed: true, black: true, oldPicture: true };
    return { mute, relayed, black };
}

/**
 * Reads the table of a `.ts` in its bytes as they come: `tell` once it is
 * there. True when there is nothing more to read.
 */
export function streamTableTold(
    tell: (sound: ListedSound) => void
): (bytes: Uint8Array) => boolean {
    let kept = new Uint8Array(0);
    return (bytes) => {
        const all = new Uint8Array(kept.length + bytes.length);
        all.set(kept);
        all.set(bytes, kept.length);
        kept = all;
        const sound = listedSound(all);
        if (sound) tell(sound);
        return !!sound || all.length > TABLE_WITHIN_BYTES;
    };
}

/**
 * hls.js's own loader of pieces, the first one's sound told as its first bytes
 * come: hls.js then hands them to its worker, and the page has them no more.
 */
export function firstPieceTold(
    tell: (sound: ListedSound) => void
): FragmentLoaderConstructor {
    let told = false;
    const read = (bytes: unknown): void => {
        if (told || !(bytes instanceof ArrayBuffer) || !bytes.byteLength)
            return;
        told = true;
        const sound = listedSound(new Uint8Array(bytes));
        if (sound) tell(sound);
    };
    return function (config: HlsConfig) {
        const loader = new config.loader(
            config
        ) as Loader<FragmentLoaderContext>;
        const load = loader.load.bind(loader);
        loader.load = (context, how, callbacks) => {
            // A sound listed apart is a piece of its own.
            if (told || context.frag.type !== 'main')
                return load(context, how, callbacks);
            const { onProgress, onSuccess } = callbacks;
            load(context, how, {
                ...callbacks,
                // Kept only where there is one: hls.js then reads as it comes.
                ...(onProgress && {
                    onProgress: (stats, asked, data, details) => {
                        read(data);
                        onProgress(stats, asked, data, details);
                    },
                }),
                onSuccess: (response, stats, asked, details) => {
                    read(response.data);
                    onSuccess(response, stats, asked, details);
                },
            });
        };
        return loader;
    } as unknown as FragmentLoaderConstructor;
}
