/** The first packets of a channel's piece, as its provider sends them. */

const PACKET = 188;
const STREAMS_PID = 0x1000;

/** A stream of a piece's table: its type, then its descriptors' bytes. */
export type TableStream = readonly [type: number, ...descriptors: number[]];

export const H264: TableStream = [0x1b];
export const AAC: TableStream = [0x0f];
export const LATM: TableStream = [0x11];
export const AC3: TableStream = [0x81];
export const EAC3: TableStream = [0x87];
/** European E-AC-3: a private track, named by its descriptor. */
export const DVB_EAC3: TableStream = [0x06, 0x7a, 1, 0];

const long = (flags: number, value: number): number[] => [
    flags | (value >> 8),
    value & 0xff,
];

function section(table: number, body: readonly number[]): number[] {
    // Its checksum, that nobody reads here, comes last.
    return [table, ...long(0xb0, body.length + 4), ...body, 0, 0, 0, 0];
}

export interface PacketOptions {
    /** The bytes of its adaptation field, before its payload. */
    readonly adaptation?: number;
    /** False: the rest of a section started before. */
    readonly starts?: boolean;
}

function packet(
    pid: number,
    content: readonly number[],
    { adaptation, starts = true }: PacketOptions = {}
): number[] {
    const bytes = [
        0x47,
        ...long(starts ? 0x40 : 0, pid),
        adaptation === undefined ? 0x10 : 0x30,
        ...(adaptation === undefined
            ? []
            : [adaptation, ...Array<number>(adaptation).fill(0xff)]),
        0,
        ...content,
    ].slice(0, PACKET);
    return [...bytes, ...Array<number>(PACKET - bytes.length).fill(0xff)];
}

/** What tells where the table of the streams is, after a network's own. */
export const programsPacket = (options?: PacketOptions): number[] =>
    packet(
        0,
        section(0, [
            ...[0, 1, 0xc1, 0, 0],
            ...[0, 0, ...long(0xe0, 0x10)],
            ...[0, 1, ...long(0xe0, STREAMS_PID)],
        ]),
        options
    );

export const streamsPacket = (
    streams: readonly TableStream[],
    options?: PacketOptions
): number[] =>
    packet(
        STREAMS_PID,
        section(2, [
            ...[0, 1, 0xc1, 0, 0, ...long(0xe0, 0x100)],
            // The program's own descriptors, before its streams.
            ...long(0xf0, 3),
            ...[0x0e, 1, 0],
            ...streams.flatMap(([type, ...descriptors], at) => [
                type,
                ...long(0xe0, 0x100 + at),
                ...long(0xf0, descriptors.length),
                ...descriptors,
            ]),
        ]),
        options
    );

/** A packet of the picture, before or after the tables. */
export const picturePacket = (): number[] => packet(0x100, [0, 0, 1, 0xe0]);

export const piece = (...streams: readonly TableStream[]): Uint8Array =>
    Uint8Array.from([
        ...programsPacket(),
        ...streamsPacket(streams),
        ...picturePacket(),
    ]);
