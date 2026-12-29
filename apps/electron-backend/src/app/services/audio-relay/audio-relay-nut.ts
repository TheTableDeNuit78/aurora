/**
 * Reads the NUT stream ffmpeg writes a picture subtitle track as (idea 17).
 *
 * Why NUT, measured on 23 Dec 2026 with the bundled ffmpeg 9.1
 * (`notes/fenetre-6-travail/idee-17`): « matroska » holds each packet back
 * until the next one — the first subtitle came out with the second —, and
 * « sup » stops the WHOLE command, picture and sound included, on one damaged
 * packet. NUT hands each packet over at once, with its time and the track's
 * own header (a DVD's palette), whatever is in it.
 *
 * One output holds one track. What cannot be read stops this reader only: the
 * pipe goes on being emptied (`push` then gives nothing), the film plays on.
 */

/** One packet of the track: its time in the stream, and its bytes. */
export interface NutPacket {
    readonly seconds: number;
    readonly data: Buffer;
}

const FILE_ID = Buffer.from('nut/multimedia container\0', 'latin1');
const MAIN_HEADER = '4e4d7a561f5f04ad';
const STREAM_HEADER = '4e5311405bf2f9db';
const SYNC_POINT = '4e4be4adeeca4569';
/** Every start code begins with « N », which no frame code may be. */
const START_CODE_BYTE = 0x4e;

const FLAG_CODED_PTS = 8;
const FLAG_STREAM_ID = 16;
const FLAG_SIZE_MSB = 32;
const FLAG_CHECKSUM = 64;
const FLAG_RESERVED = 128;
const FLAG_HEADER_IDX = 1024;
const FLAG_MATCH_TIME = 2048;
const FLAG_CODED = 4096;
const FLAG_INVALID = 8192;

/** A packet longer than this is no subtitle: the stream is given up. */
const MAX_PENDING_BYTES = 16 * 1024 * 1024;

/** Thrown when the unit being read goes past the bytes received so far. */
const MORE = Symbol('more');

interface FrameCode {
    readonly flags: number;
    readonly sizeMul: number;
    readonly sizeLsb: number;
    readonly ptsDelta: number;
    readonly reserved: number;
    readonly headerIdx: number;
}

interface TimeBase {
    readonly num: number;
    readonly den: number;
}

class Cursor {
    constructor(
        readonly bytes: Buffer,
        public at: number,
        private readonly end = bytes.length
    ) {}

    get left(): number {
        return this.end - this.at;
    }

    byte(): number {
        if (this.at >= this.end) throw MORE;
        return this.bytes[this.at++];
    }

    take(length: number): Buffer {
        if (this.at + length > this.end) throw MORE;
        this.at += length;
        return this.bytes.subarray(this.at - length, this.at);
    }

    /** NUT's « v »: 7 bits a byte, the highest first. */
    value(): number {
        let value = 0;
        for (;;) {
            const byte = this.byte();
            value = value * 128 + (byte & 127);
            if (!Number.isSafeInteger(value)) throw new Error('nut: number');
            if (byte < 128) return value;
        }
    }

    /** NUT's « s »: 0, 1, -1, 2, -2… */
    signed(): number {
        const value = this.value() + 1;
        return value % 2 ? -(value - 1) / 2 : value / 2;
    }

    block(): Buffer {
        return this.take(this.value());
    }
}

export class NutReader {
    private pending: Buffer = Buffer.alloc(0);
    private started = false;
    private broken = false;
    private timeBases: TimeBase[] = [];
    private frameCodes: FrameCode[] = [];
    private elided: Buffer[] = [Buffer.alloc(0)];
    private timeBase: TimeBase | null = null;
    private ptsShift = 0;
    private lastPts = 0;
    private header: Buffer = Buffer.alloc(0);

    /** The track's own header (a DVD's « size » and « palette » lines). */
    get codecData(): Buffer {
        return this.header;
    }

    /** The packets `chunk` completed, in order. */
    push(chunk: Buffer): NutPacket[] {
        if (this.broken) return [];
        this.pending = this.pending.length
            ? Buffer.concat([this.pending, chunk])
            : chunk;
        const packets: NutPacket[] = [];
        let done = 0;
        try {
            while (done < this.pending.length) {
                const cursor = new Cursor(this.pending, done);
                const packet = this.unit(cursor);
                // Read whole: only now is it gone from what is pending.
                done = cursor.at;
                if (packet) packets.push(packet);
            }
        } catch (error) {
            if (error !== MORE) this.broken = true;
        }
        this.pending = this.pending.subarray(done);
        if (this.pending.length > MAX_PENDING_BYTES) this.broken = true;
        if (this.broken) this.pending = Buffer.alloc(0);
        return packets;
    }

    private unit(cursor: Cursor): NutPacket | null {
        if (!this.started) {
            if (!cursor.take(FILE_ID.length).equals(FILE_ID))
                throw new Error('nut: not a NUT stream');
            this.started = true;
            return null;
        }
        if (cursor.bytes[cursor.at] !== START_CODE_BYTE)
            return this.frame(cursor);
        const code = cursor.take(8).toString('hex');
        const length = cursor.value();
        if (length > 4096) cursor.take(4);
        const payload = cursor.take(length);
        // Its last 4 bytes are a checksum: a pipe loses nothing.
        const inside = new Cursor(payload, 0, payload.length - 4);
        try {
            if (code === MAIN_HEADER) this.main(inside);
            else if (code === STREAM_HEADER) this.stream(inside);
            else if (code === SYNC_POINT) this.sync(inside);
        } catch {
            // Whole, yet short of its own fields: never « wait for more ».
            throw new Error('nut: header');
        }
        return null;
    }

    private main(cursor: Cursor): void {
        const version = cursor.value();
        if (version > 3) cursor.value();
        if (cursor.value() !== 1) throw new Error('nut: streams');
        cursor.value();
        const bases = cursor.value();
        this.timeBases = [];
        for (let i = 0; i < bases; i++)
            this.timeBases.push({ num: cursor.value(), den: cursor.value() });
        this.frameCodes = readFrameCodes(cursor);
        this.elided = [Buffer.alloc(0)];
        if (cursor.left > 0) {
            const count = cursor.value();
            for (let i = 0; i < count; i++)
                this.elided.push(Buffer.from(cursor.block()));
        }
    }

    private stream(cursor: Cursor): void {
        cursor.value();
        cursor.value();
        cursor.block();
        this.timeBase = this.timeBases[cursor.value()] ?? null;
        this.ptsShift = cursor.value();
        cursor.value();
        cursor.value();
        cursor.value();
        this.header = Buffer.from(cursor.block());
    }

    /** The clock every time written as a difference starts from. */
    private sync(cursor: Cursor): void {
        const coded = cursor.value();
        const from = this.timeBases[coded % this.timeBases.length];
        const to = this.timeBase;
        if (!from || !to) return;
        const ticks = Math.floor(coded / this.timeBases.length);
        this.lastPts = Math.floor(
            (ticks * from.num * to.den) / (from.den * to.num)
        );
    }

    private frame(cursor: Cursor): NutPacket | null {
        const code = this.frameCodes[cursor.byte()];
        const base = this.timeBase;
        if (!code || !base || code.flags & FLAG_INVALID)
            throw new Error('nut: frame');
        let flags = code.flags;
        if (flags & FLAG_CODED) flags ^= cursor.value();
        if (flags & FLAG_STREAM_ID) cursor.value();
        const pts =
            flags & FLAG_CODED_PTS
                ? this.fullPts(cursor.value())
                : this.lastPts + code.ptsDelta;
        let size = code.sizeLsb;
        if (flags & FLAG_SIZE_MSB) size += code.sizeMul * cursor.value();
        if (flags & FLAG_MATCH_TIME) cursor.signed();
        let headerIdx = code.headerIdx;
        if (flags & FLAG_HEADER_IDX) headerIdx = cursor.value();
        let reserved = code.reserved;
        if (flags & FLAG_RESERVED) reserved = cursor.value();
        for (let i = 0; i < reserved; i++) cursor.value();
        if (flags & FLAG_CHECKSUM) cursor.take(4);
        const elided = this.elided[size > 4096 ? 0 : headerIdx];
        if (!elided || size < elided.length) throw new Error('nut: size');
        if (size > MAX_PENDING_BYTES) throw new Error('nut: size');
        const rest = cursor.take(size - elided.length);
        this.lastPts = pts;
        if (size === 0) return null;
        return {
            seconds: (pts * base.num) / base.den,
            // Its own copy: the pipe's chunk is far larger than a subtitle.
            data: Buffer.concat([elided, rest]),
        };
    }

    /** A time written by its lowest bits only, next to the last one. */
    private fullPts(coded: number): number {
        const span = 2 ** this.ptsShift;
        if (coded >= span) return coded - span;
        const from = this.lastPts - Math.floor((span - 1) / 2);
        return from + ((((coded - from) % span) + span) % span);
    }
}

function readFrameCodes(cursor: Cursor): FrameCode[] {
    const codes: FrameCode[] = [];
    let ptsDelta = 0;
    let sizeMul = 1;
    let headerIdx = 0;
    while (codes.length < 256) {
        const flags = cursor.value();
        const fields = cursor.value();
        if (fields > 0) ptsDelta = cursor.signed();
        if (fields > 1) sizeMul = cursor.value();
        if (fields > 2) cursor.value();
        const size = fields > 3 ? cursor.value() : 0;
        const reserved = fields > 4 ? cursor.value() : 0;
        const count = fields > 5 ? cursor.value() : sizeMul - size;
        if (fields > 6) cursor.signed();
        if (fields > 7) headerIdx = cursor.value();
        for (let i = 8; i < fields; i++) cursor.value();
        if (count <= 0) throw new Error('nut: frame codes');
        for (let i = 0; i < count && codes.length < 256; i++) {
            if (codes.length === START_CODE_BYTE) {
                codes.push({ ...NO_FRAME });
                i -= 1;
                continue;
            }
            codes.push({
                flags,
                sizeMul,
                sizeLsb: size + i,
                ptsDelta,
                reserved,
                headerIdx,
            });
        }
    }
    return codes;
}

const NO_FRAME: FrameCode = {
    flags: FLAG_INVALID,
    sizeMul: 1,
    sizeLsb: 0,
    ptsDelta: 0,
    reserved: 0,
    headerIdx: 0,
};
