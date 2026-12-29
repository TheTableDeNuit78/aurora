/**
 * A Matroska film whose H.264 units have 3-byte lengths, as some of the provider's episodes do (Dragon Ball Z, 1 and 8).
 * No tool writes one: ffmpeg only knows 4. Synthetic, made from an H.264 stream it encoded:
 * one access unit delimiter before each picture, no B-frames, the same SPS and PPS all along.
 */

const DELIMITER = 9;
const SPS = 7;
const PPS = 8;
const KEY_PICTURE = 5;

/** The units of an Annex B stream, without their start codes. */
function units(stream) {
    const starts = [];
    for (let i = 0; i + 2 < stream.length; i++) {
        if (stream[i] === 0 && stream[i + 1] === 0 && stream[i + 2] === 1) {
            starts.push(i);
            i += 2;
        }
    }
    return starts.map((start, rank) => {
        let end = starts[rank + 1] ?? stream.length;
        // The zeros before a start code belong to it; a unit never ends with one.
        while (end > start + 3 && stream[end - 1] === 0) end--;
        return stream.subarray(start + 3, end);
    });
}

const type = (unit) => unit[0] & 31;
const number = (value, bytes) =>
    Array.from(
        { length: bytes },
        (_, i) => Math.floor(value / 256 ** (bytes - 1 - i)) % 256
    );

/** An EBML element: its id, its size on 8 bytes, what it holds. */
function element(id, ...content) {
    const body = Buffer.concat(content.map((part) => Buffer.from(part)));
    const name = id.toString(16);
    return Buffer.concat([
        Buffer.from(name.padStart(name.length + (name.length % 2), '0'), 'hex'),
        Buffer.from([1, ...number(body.length, 7)]),
        body,
    ]);
}
const float = (value) => {
    const out = Buffer.alloc(8);
    out.writeDoubleBE(value);
    return out;
};

/** AVCDecoderConfigurationRecord (ISO 14496-15): 0xfc | 2 says « lengths on 3 bytes ». */
const header = (sps, pps) => [
    ...[1, sps[1], sps[2], sps[3], 0xfc | 2],
    ...[0xe0 | 1, ...number(sps.length, 2), ...sps],
    ...[1, ...number(pps.length, 2), ...pps],
];

/** The film, a cluster per key picture. */
export function shortLengthFilm(stream, { width, height, fps }) {
    const all = units(stream);
    const sps = all.find((unit) => type(unit) === SPS);
    const pps = all.find((unit) => type(unit) === PPS);
    if (!sps || !pps) throw new Error('no SPS or no PPS in the H.264 stream');

    const pictures = [];
    for (const unit of all) {
        if (type(unit) === DELIMITER) pictures.push({ units: [], key: false });
        else if (!pictures.length)
            throw new Error('no delimiter before the first picture');
        else if (type(unit) !== SPS && type(unit) !== PPS) {
            pictures.at(-1).units.push(unit);
            if (type(unit) === KEY_PICTURE) pictures.at(-1).key = true;
        }
    }
    if (!pictures[0]?.key)
        throw new Error('the film does not begin with a key picture');

    const ms = (rank) => Math.round((rank * 1000) / fps);
    const clusters = [];
    pictures.forEach(({ units: parts, key }, rank) => {
        if (key) clusters.push({ at: ms(rank), blocks: [] });
        const cluster = clusters.at(-1);
        cluster.blocks.push(
            element(
                0xa3,
                [0x81, ...number(ms(rank) - cluster.at, 2), key ? 0x80 : 0],
                ...parts.flatMap((unit) => [number(unit.length, 3), unit])
            )
        );
    });

    return Buffer.concat([
        element(
            0x1a45dfa3,
            element(0x4286, [1]),
            element(0x42f7, [1]),
            element(0x42f2, [4]),
            element(0x42f3, [8]),
            element(0x4282, Buffer.from('matroska')),
            element(0x4287, [4]),
            element(0x4285, [2])
        ),
        element(
            0x18538067,
            element(
                0x1549a966,
                element(0x2ad7b1, number(1_000_000, 3)), // times in milliseconds
                element(0x4489, float(ms(pictures.length))),
                element(0x4d80, Buffer.from('aurora')),
                element(0x5741, Buffer.from('aurora'))
            ),
            element(
                0x1654ae6b,
                element(
                    0xae,
                    element(0xd7, [1]),
                    element(0x73c5, [1]),
                    element(0x83, [1]), // a picture
                    element(0x9c, [0]),
                    element(0x86, Buffer.from('V_MPEG4/ISO/AVC')),
                    element(0x63a2, header(sps, pps)),
                    element(0x23e383, number(Math.round(1e9 / fps), 4)),
                    element(
                        0xe0,
                        element(0xb0, number(width, 2)),
                        element(0xba, number(height, 2))
                    )
                )
            ),
            ...clusters.map(({ at, blocks }) =>
                element(0x1f43b675, element(0xe7, number(at, 4)), ...blocks)
            )
        ),
    ]);
}
