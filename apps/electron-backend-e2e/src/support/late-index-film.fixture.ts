import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/** Where `episode.webm` (30 s, 2 images a second) has what is changed here. */
const SEGMENT_SIZE_AT = 42;
const SEGMENT_FROM = 48;
const TABLE_AT = 48;
const TABLE_BYTES = 58;
/** Its last entry, 15 bytes, ends the table: the place of the jumps (`Cues`). */
const CUES_ENTRY_BYTES = 15;
const AFTER_TABLE_PADDING = 209;
/** Its first group of pictures: its size and time, then 11 of them. */
const FIRST_GROUP_AT = 467;
const FIRST_PICTURES_AT = 476;
/** The ten after the first one: each says « nothing changed ». */
const NEXT_PICTURES_AT = 518;
const SECOND_GROUP_AT = 757;
/** What the first 4 of these take: the last group, 2.5 s, has no more. */
const LAST_NEXT_BYTES = 96;
/**
 * Its first picture is all black: nothing tells it from a picture that never
 * came. This one, as wide and as high, is half blue and half orange (VP8), and
 * the ten after it leave it as it is.
 */
const COLOURED_PICTURE = Buffer.from(
    'EAUAnQEqQAAkAABHCIWFiIWEiAICAnXVC/gP4A8pUxHgP4A/qBuIAI3nqcBytODA2AD+++/j1zeh5fDm3+n/+qw/2nxNzZDHP3h3KJBOTvEw',
    'base64'
);
const GROUPS = 6;
const GROUP_MS = 5_500;
/**
 * The groups before what is held back, 44 pictures: under 5 images a second,
 * the player reads 40 to know their pace before it opens a film.
 */
const GROUPS_IN_22_SECONDS = 4;

/**
 * The same film as heavy as a real one, its first 22 seconds apart from the
 * others, and its index the last thing in it — as most `.mkv` are.
 *
 * The clip has one key picture, its first: any jump would read all of it, up
 * to what is held back. As in a real film, each group here starts with one
 * (the first group again, at its own time), and the index names them all.
 */
export function lateIndexFilm(): {
    readonly bytes: Buffer;
    /** The place of its index. */
    readonly indexAt: number;
    /** Within what separates its first 22 seconds from the rest. */
    readonly heldFrom: number;
} {
    const clip = readFileSync(
        join(__dirname, '../../../web-e2e/src/fixtures/playback/episode.webm')
    );
    const first = Buffer.concat([
        // The track, the time and the flags of the picture it replaces.
        Buffer.from([0xa3, 0x80 | (4 + COLOURED_PICTURE.length)]),
        clip.subarray(FIRST_PICTURES_AT + 2, FIRST_PICTURES_AT + 6),
        COLOURED_PICTURE,
    ]);
    const next = clip.subarray(NEXT_PICTURES_AT, SECOND_GROUP_AT);
    const groups = Array.from({ length: GROUPS }, (_, group) =>
        element(
            '1f43b675',
            element('e7', number(group * GROUP_MS)),
            first,
            group < GROUPS - 1 ? next : next.subarray(0, LAST_NEXT_BYTES)
        )
    );
    const inOrder = [
        ...groups.slice(0, GROUPS_IN_22_SECONDS),
        padding(400 * 1024),
        ...groups.slice(GROUPS_IN_22_SECONDS),
        // Wider than what the app asks before the index (64 KB): the rest of
        // the pictures never comes with it.
        padding(128 * 1024),
    ];
    const placeOf = (part: Buffer) =>
        FIRST_GROUP_AT +
        Buffer.concat(inOrder.slice(0, inOrder.indexOf(part))).length;
    const index = element(
        '1c53bb6b',
        ...groups.map((group, at) =>
            element(
                'bb',
                element('b3', number(at * GROUP_MS)),
                element(
                    'b7',
                    element('f7', Buffer.from([1])),
                    element('f1', number(placeOf(group) - SEGMENT_FROM))
                )
            )
        )
    );
    const indexAt = FIRST_GROUP_AT + Buffer.concat(inOrder).length;

    const cuesEntry = Buffer.from('4dbb8e53ab841c53bb6b53ac8400000000', 'hex');
    cuesEntry.writeUInt32BE(indexAt - SEGMENT_FROM, cuesEntry.length - 4);
    const kept = clip.subarray(
        TABLE_AT + 5,
        TABLE_AT + 5 + TABLE_BYTES - CUES_ENTRY_BYTES
    );
    const table = Buffer.concat([
        Buffer.from('114d9b74', 'hex'),
        Buffer.from([0x80 | (kept.length + cuesEntry.length)]),
        kept,
        cuesEntry,
    ]);
    const bytes = Buffer.concat([
        clip.subarray(0, TABLE_AT),
        table,
        padding(AFTER_TABLE_PADDING - TABLE_AT - table.length),
        clip.subarray(AFTER_TABLE_PADDING, FIRST_GROUP_AT),
        ...inOrder,
        index,
    ]);
    bytes.writeUIntBE(bytes.length - SEGMENT_FROM, SEGMENT_SIZE_AT, 6);
    return {
        bytes,
        // More than what the app checks again before it goes on (256 KB): less,
        // and it would ask for the whole film to check it.
        heldFrom: 356 * 1024,
        indexAt,
    };
}

/** A part of the film: its id, its size on four bytes, what it holds. */
function element(id: string, ...held: Buffer[]): Buffer {
    const content = Buffer.concat(held);
    return Buffer.concat([
        Buffer.from(id, 'hex'),
        number(0x10000000 + content.length),
        content,
    ]);
}

function number(value: number): Buffer {
    const bytes = Buffer.alloc(4);
    bytes.writeUInt32BE(value);
    return bytes;
}

/** `length` bytes a player skips (`Void`). */
function padding(length: number): Buffer {
    const bytes = Buffer.alloc(length);
    bytes.set([0xec, 0x01]);
    bytes.writeUIntBE(length - 9, 3, 6);
    return bytes;
}
