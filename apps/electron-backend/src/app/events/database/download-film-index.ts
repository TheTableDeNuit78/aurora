import { open, type FileHandle } from 'node:fs/promises';

/** Everything that comes before the pictures of a `.mkv` or `.webm` fits. */
const HEAD_BYTES = 64 * 1024;

/** The first box of an MP4 or a QuickTime film. */
const MP4_BOX = /^(ftyp|moov|mdat|free|skip|wide)$/;
/** `size` (32 bits), `type`, and the 64-bit size of a box over 4 GB. */
const BOX_HEADER_BYTES = 16;
/** What comes before the film's own boxes is a handful (`ftyp`, `free`…). */
const BOXES_LOOKED_AT = 16;

/** Matroska (`.mkv`, `.webm`): the elements that say where the others are. */
const EBML_HEADER = 0x1a45dfa3;
const SEGMENT = 0x18538067;
const SEEK_HEAD = 0x114d9b74;
const SEEK = 0x4dbb;
const SEEK_ID = 0x53ab;
const SEEK_POSITION = 0x53ac;
const CLUSTER = 0x1f43b675;

interface MatroskaElement {
    readonly id: number;
    /** Its content, `end` not included. */
    readonly from: number;
    readonly end: number;
}

/**
 * Idea 131: what the player looks up past what is on the disk — the place of
 * its first byte — in a film still downloading; `'here'` when it needs nothing
 * more to start and to jump, `null` when its first bytes do not tell yet.
 */
export async function filmIndexAt(
    partialPath: string
): Promise<number | 'here' | null> {
    const file = await open(partialPath, 'r').catch(() => null);
    if (!file) return null;
    try {
        const { buffer, bytesRead } = await file.read(
            Buffer.alloc(HEAD_BYTES),
            0,
            HEAD_BYTES,
            0
        );
        if (bytesRead < BOX_HEADER_BYTES) return null;
        const head = buffer.subarray(0, bytesRead);
        const places =
            head.readUInt32BE(0) === EBML_HEADER
                ? matroskaPlaces(head)
                : MP4_BOX.test(head.toString('latin1', 4, 8))
                  ? await mp4Places(file)
                  : [];
        if (!places) return null;
        const written = (await file.stat()).size;
        const toCome = places.filter((place) => place >= written);
        return toCome.length > 0 ? Math.min(...toCome) : 'here';
    } finally {
        await file.close();
    }
}

/** An MP4 whose index (`moov`) follows its pictures (`mdat`) starts by it. */
async function mp4Places(file: FileHandle): Promise<number[] | null> {
    const header = Buffer.alloc(BOX_HEADER_BYTES);
    let at = 0;
    for (let box = 0; box < BOXES_LOOKED_AT; box++) {
        const { bytesRead } = await file.read(header, 0, header.length, at);
        // Not come yet: the next « Lecture » asks again.
        if (bytesRead < header.length) return null;
        const type = header.toString('latin1', 4, 8);
        if (type === 'moov') return [];
        const size = header.readUInt32BE(0);
        const length = size === 1 ? Number(header.readBigUInt64BE(8)) : size;
        // 0 is « to the end of the file »; under a header, not a box.
        if (length < 8) return null;
        at += length;
        if (type === 'mdat') return [at];
    }
    return null;
}

/**
 * A `.mkv` begins with a table of its parts (`SeekHead`): its jumps (`Cues`)
 * and its tags are most often the last ones. Without that table, the player
 * looks nothing up.
 */
function matroskaPlaces(head: Buffer): number[] | null {
    const segment = elementsOf(head, 0, head.length).find(
        ({ id }) => id === SEGMENT
    );
    const parts = segment ? elementsOf(head, segment.from, head.length) : [];
    const table = parts.find(({ id }) => id === SEEK_HEAD);
    if (segment && table) {
        return table.end <= head.length
            ? seekPlaces(head, table, segment.from)
            : null;
    }
    const pictures = parts.some(({ id }) => id === CLUSTER);
    return pictures || head.length === HEAD_BYTES ? [] : null;
}

function seekPlaces(
    head: Buffer,
    table: MatroskaElement,
    segmentFrom: number
): number[] {
    return elementsOf(head, table.from, table.end)
        .filter(({ id }) => id === SEEK)
        .flatMap((seek) => {
            const said = new Map(
                elementsOf(head, seek.from, seek.end).map((part) => [
                    part.id,
                    head
                        .subarray(part.from, part.end)
                        .reduce((value, byte) => value * 256 + byte, 0),
                ])
            );
            const place = said.get(SEEK_POSITION);
            return place === undefined || said.get(SEEK_ID) === CLUSTER
                ? []
                : [segmentFrom + place];
        });
}

/** The elements side by side in `bytes`, the last one perhaps cut short. */
function elementsOf(
    bytes: Buffer,
    from: number,
    end: number
): MatroskaElement[] {
    const elements: MatroskaElement[] = [];
    let at = from;
    while (at < end) {
        const id = readNumber(bytes, at, true);
        const size = id && readNumber(bytes, id.next, false);
        if (!size) break;
        at = size.next + size.value;
        elements.push({ end: at, from: size.next, id: id.value });
    }
    return elements;
}

/**
 * A number of Matroska: the zeros before its first bit say how many bytes it
 * has. An id keeps that bit, a size does not.
 */
function readNumber(
    bytes: Buffer,
    at: number,
    keepsMark: boolean
): { readonly next: number; readonly value: number } | null {
    const first = bytes[at];
    if (!first) return null;
    const length = Math.clz32(first) - 23;
    if (at + length > bytes.length) return null;
    let value = keepsMark ? first : first & (0xff >> length);
    for (let next = 1; next < length; next++) {
        value = value * 256 + bytes[at + next];
    }
    return { next: at + length, value };
}
