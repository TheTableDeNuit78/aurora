/**
 * The Google Cast wire format (C228 d, Hugo, 30 Nov 2026 at 17:13: « Ce
 * que moi je veux, c'est Chromecast »).
 *
 * Electron has no Cast sender and will not get one (electron#869, closed
 * « not planned » in Jan 2025), and the Node libraries are unmaintained
 * since 2021-2024 (`notes/fenetre-1-30nov/restes/c228/tri.md`). The protocol
 * is small, so it is written here, as VLC and Fliks do: over TLS on port
 * 8009, each message is a 4-byte big-endian length followed by a protobuf
 * `CastMessage`:
 *   1 protocol_version (varint, 0 = CASTV2_1_0)
 *   2 source_id        (string)
 *   3 destination_id   (string)
 *   4 namespace        (string)
 *   5 payload_type     (varint, 0 = STRING, 1 = BINARY)
 *   6 payload_utf8     (string)
 *   7 payload_binary   (bytes)
 */

export interface CastMessage {
    readonly sourceId: string;
    readonly destinationId: string;
    readonly namespace: string;
    /** The JSON text of a STRING message ('' for a binary one). */
    readonly data: string;
}

/** The largest message a receiver may send (64 KiB in the Cast sources). */
export const CAST_MAX_MESSAGE_BYTES = 65536;

export const CAST_NAMESPACE = {
    connection: 'urn:x-cast:com.google.cast.tp.connection',
    heartbeat: 'urn:x-cast:com.google.cast.tp.heartbeat',
    receiver: 'urn:x-cast:com.google.cast.receiver',
    media: 'urn:x-cast:com.google.cast.media',
} as const;

/** Google's Default Media Receiver: free, no registration (tri.md, Ajout A). */
export const CAST_DEFAULT_RECEIVER_APP_ID = 'CC1AD845';

function varint(value: number): Buffer {
    const bytes: number[] = [];
    let rest = value >>> 0;
    while (rest > 0x7f) {
        bytes.push((rest & 0x7f) | 0x80);
        rest >>>= 7;
    }
    bytes.push(rest);
    return Buffer.from(bytes);
}

function stringField(field: number, value: string): Buffer {
    const bytes = Buffer.from(value, 'utf8');
    return Buffer.concat([varint((field << 3) | 2), varint(bytes.length), bytes]);
}

/** One framed message, ready to write to the TLS socket. */
export function encodeCastMessage(message: CastMessage): Buffer {
    const body = Buffer.concat([
        varint((1 << 3) | 0),
        varint(0),
        stringField(2, message.sourceId),
        stringField(3, message.destinationId),
        stringField(4, message.namespace),
        varint((5 << 3) | 0),
        varint(0),
        stringField(6, message.data),
    ]);
    const length = Buffer.alloc(4);
    length.writeUInt32BE(body.length, 0);
    return Buffer.concat([length, body]);
}

function readVarint(
    buffer: Buffer,
    offset: number
): { value: number; next: number } {
    let value = 0;
    let shift = 0;
    let position = offset;
    for (;;) {
        if (position >= buffer.length || shift > 28) {
            throw new Error('Cast message: truncated varint');
        }
        const byte = buffer[position++];
        value |= (byte & 0x7f) << shift;
        if ((byte & 0x80) === 0) break;
        shift += 7;
    }
    return { value: value >>> 0, next: position };
}

/** One `CastMessage` body (without its 4-byte length). */
export function decodeCastMessage(body: Buffer): CastMessage {
    const text: Record<number, string> = {};
    let offset = 0;
    while (offset < body.length) {
        const key = readVarint(body, offset);
        offset = key.next;
        const field = key.value >>> 3;
        const wire = key.value & 7;
        if (wire === 0) {
            offset = readVarint(body, offset).next;
        } else if (wire === 2) {
            const length = readVarint(body, offset);
            const end = length.next + length.value;
            if (end > body.length) {
                throw new Error('Cast message: truncated field');
            }
            if (field >= 2 && field <= 6) {
                text[field] = body.toString('utf8', length.next, end);
            }
            offset = end;
        } else if (wire === 1) {
            offset += 8;
        } else if (wire === 5) {
            offset += 4;
        } else {
            throw new Error(`Cast message: unknown wire type ${wire}`);
        }
    }
    return {
        sourceId: text[2] ?? '',
        destinationId: text[3] ?? '',
        namespace: text[4] ?? '',
        data: text[6] ?? '',
    };
}

/**
 * Cuts a TCP stream into messages: feed it each chunk, it returns the
 * messages it completed and keeps the rest for the next chunk.
 */
export class CastFrameReader {
    private pending = Buffer.alloc(0);

    push(chunk: Buffer): CastMessage[] {
        this.pending = Buffer.concat([this.pending, chunk]);
        const messages: CastMessage[] = [];
        while (this.pending.length >= 4) {
            const length = this.pending.readUInt32BE(0);
            if (length > CAST_MAX_MESSAGE_BYTES) {
                throw new Error(`Cast message too large: ${length} bytes`);
            }
            if (this.pending.length < 4 + length) break;
            messages.push(decodeCastMessage(this.pending.subarray(4, 4 + length)));
            this.pending = this.pending.subarray(4 + length);
        }
        return messages;
    }
}
