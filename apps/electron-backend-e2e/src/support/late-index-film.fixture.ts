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
/**
 * Its fifth group of pictures, 44 of them before it: under 5 images a second,
 * the player reads 40 to know their pace before it opens a film.
 */
const PICTURES_AT_22_SECONDS = 1576;
const CUES_AT = 1978;

/**
 * The same film as heavy as a real one, its first 22 seconds apart from the
 * others, and its index the last thing in it — as most `.mkv` are.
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
    const beforeRest = padding(400 * 1024);
    // Wider than what the app asks before the index (64 KB): the rest of the
    // pictures never comes with it.
    const beforeIndex = padding(128 * 1024);
    const added = beforeRest.length + beforeIndex.length;
    const indexAt = CUES_AT + added;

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
    const head = Buffer.concat([
        clip.subarray(0, TABLE_AT),
        table,
        padding(AFTER_TABLE_PADDING - TABLE_AT - table.length),
        clip.subarray(AFTER_TABLE_PADDING, PICTURES_AT_22_SECONDS),
    ]);
    head.writeUIntBE(clip.length - SEGMENT_FROM + added, SEGMENT_SIZE_AT, 6);
    return {
        bytes: Buffer.concat([
            head,
            beforeRest,
            clip.subarray(PICTURES_AT_22_SECONDS, CUES_AT),
            beforeIndex,
            clip.subarray(CUES_AT),
        ]),
        // More than what the app checks again before it goes on (256 KB): less,
        // and it would ask for the whole film to check it.
        heldFrom: 356 * 1024,
        indexAt,
    };
}

/** `length` bytes a player skips (`Void`). */
function padding(length: number): Buffer {
    const bytes = Buffer.alloc(length);
    bytes.set([0xec, 0x01]);
    bytes.writeUIntBE(length - 9, 3, 6);
    return bytes;
}
