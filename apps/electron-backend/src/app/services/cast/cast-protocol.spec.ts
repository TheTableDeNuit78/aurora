import {
    CAST_NAMESPACE,
    CastFrameReader,
    decodeCastMessage,
    encodeCastMessage,
} from './cast-protocol';

const PING = {
    sourceId: 'sender-0',
    destinationId: 'receiver-0',
    namespace: CAST_NAMESPACE.heartbeat,
    data: '{"type":"PING"}',
};

/** The bytes a Cast sender writes for PING, field by field (protobuf). */
function handWrittenPing(): Buffer {
    const text = (tag: number, value: string) => [
        tag,
        Buffer.byteLength(value),
        ...Buffer.from(value),
    ];
    const body = Buffer.from([
        0x08,
        0x00, // 1 protocol_version = CASTV2_1_0
        ...text(0x12, 'sender-0'), // 2 source_id
        ...text(0x1a, 'receiver-0'), // 3 destination_id
        ...text(0x22, 'urn:x-cast:com.google.cast.tp.heartbeat'), // 4
        0x28,
        0x00, // 5 payload_type = STRING
        ...text(0x32, '{"type":"PING"}'), // 6 payload_utf8
    ]);
    const length = Buffer.alloc(4);
    length.writeUInt32BE(body.length, 0);
    return Buffer.concat([length, body]);
}

describe('cast-protocol (C228 d)', () => {
    it('writes a message exactly as the Cast wire format wants it', () => {
        expect(encodeCastMessage(PING).equals(handWrittenPing())).toBe(true);
    });

    it('reads back what it writes, accents and long payloads included', () => {
        const message = {
            sourceId: 'sender-aurora',
            destinationId: 'web-5',
            namespace: CAST_NAMESPACE.media,
            data: JSON.stringify({
                type: 'LOAD',
                media: { metadata: { title: 'Épisode 3 — « Noël »' } },
                pad: 'x'.repeat(300), // a length over 127: a 2-byte varint
            }),
        };
        expect(decodeCastMessage(encodeCastMessage(message).subarray(4))).toEqual(
            message
        );
    });

    it('skips the fields it does not use (a binary payload, a varint)', () => {
        const body = Buffer.concat([
            encodeCastMessage(PING).subarray(4),
            Buffer.from([0x3a, 0x02, 0xff, 0xfe]), // 7 payload_binary
            Buffer.from([0x40, 0x96, 0x01]), // field 8, varint 150
        ]);
        expect(decodeCastMessage(body)).toEqual(PING);
    });

    it('cuts a stream into messages, whatever the chunks', () => {
        const pong = { ...PING, data: '{"type":"PONG"}' };
        const stream = Buffer.concat([
            encodeCastMessage(PING),
            encodeCastMessage(pong),
        ]);
        const reader = new CastFrameReader();
        const seen = [
            ...reader.push(stream.subarray(0, 3)), // not even the length
            ...reader.push(stream.subarray(3, 30)),
            ...reader.push(stream.subarray(30)), // the end of 1, all of 2
        ];
        expect(seen).toEqual([PING, pong]);
    });

    it('refuses a length no receiver sends, instead of waiting forever', () => {
        const reader = new CastFrameReader();
        const huge = Buffer.alloc(4);
        huge.writeUInt32BE(10_000_000, 0);
        expect(() => reader.push(huge)).toThrow(/too large/);
    });
});
