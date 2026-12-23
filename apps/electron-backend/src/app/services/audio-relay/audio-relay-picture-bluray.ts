import {
    isDrawableSize,
    type IndexedPixels,
    type ShownPicture,
    type SubtitlePicture,
} from './audio-relay-picture';

/**
 * A Blu-ray's subtitles (PGS), packet by packet (idea 17).
 *
 * A « display set » is what the screen shows from its time on, until the next
 * set — a set with no object clears it. It names objects (compressed pictures)
 * and a palette sent with it, or before it in the same « epoch ». An MKV holds
 * a set per packet; an MPEG-TS cuts it, a segment per packet.
 */

const PALETTE = 0x14;
const OBJECT = 0x15;
const COMPOSITION = 0x16;
const END = 0x80;

interface StoredObject {
    readonly width: number;
    readonly height: number;
    readonly expected: number;
    readonly parts: Buffer[];
    length: number;
}

interface Placed {
    readonly object: StoredObject;
    /** Its top left corner on the plane. */
    readonly x: number;
    readonly y: number;
    /** The part of the object shown: all of it, unless cropped. */
    readonly cropX: number;
    readonly cropY: number;
    readonly width: number;
    readonly height: number;
}

interface Composition {
    readonly planeWidth: number;
    readonly planeHeight: number;
    readonly paletteId: number;
    readonly objects: readonly {
        readonly id: number;
        readonly x: number;
        readonly y: number;
        readonly crop: {
            readonly x: number;
            readonly y: number;
            readonly width: number;
            readonly height: number;
        } | null;
    }[];
}

/** Reads one track; a jump starts another, for no set before it is known. */
export class BluraySubtitleReader {
    private readonly objects = new Map<number, StoredObject>();
    private readonly palettes = new Map<number, Uint8Array>();
    private hd = true;
    /** The set under way, and the time it shows from. */
    private open: { set: Composition; seconds: number } | null = null;

    /** What the screen shows once this packet is read; null: as before. */
    read(packet: Buffer, seconds: number): ShownPicture | null {
        let segments = 0;
        let ended = false;
        let at = 0;
        while (at + 3 <= packet.length) {
            const type = packet[at];
            const end = at + 3 + packet.readUInt16BE(at + 1);
            // Damaged: what was read stands, the rest is left.
            if (end > packet.length) break;
            const body = packet.subarray(at + 3, end);
            if (type === COMPOSITION) {
                const set = this.composition(body);
                if (set) this.open = { set, seconds };
            } else if (type === PALETTE) this.palette(body);
            else if (type === OBJECT) this.object(body);
            else if (type === END) ended = true;
            segments += 1;
            at = end;
        }
        const open = this.open;
        // A segment alone: the rest of its set comes in the next packets.
        if (!open || (!ended && segments < 2)) return null;
        this.open = null;
        return {
            startSeconds: open.seconds,
            endSeconds: null,
            picture: this.picture(open.set),
        };
    }

    private composition(body: Buffer): Composition | null {
        if (body.length < 11) return null;
        // An epoch, or a point one may start reading from: all is sent again.
        if (body[7] & 0xc0) {
            this.objects.clear();
            this.palettes.clear();
        }
        const planeWidth = body.readUInt16BE(0);
        const planeHeight = body.readUInt16BE(2);
        this.hd = planeHeight > 576;
        const objects: Composition['objects'][number][] = [];
        let at = 11;
        for (let i = 0; i < body[10] && at + 8 <= body.length; i++) {
            const cropped = (body[at + 3] & 0x80) !== 0;
            if (cropped && at + 16 > body.length) break;
            objects.push({
                id: body.readUInt16BE(at),
                x: body.readUInt16BE(at + 4),
                y: body.readUInt16BE(at + 6),
                crop: cropped
                    ? {
                          x: body.readUInt16BE(at + 8),
                          y: body.readUInt16BE(at + 10),
                          width: body.readUInt16BE(at + 12),
                          height: body.readUInt16BE(at + 14),
                      }
                    : null,
            });
            at += cropped ? 16 : 8;
        }
        return { planeWidth, planeHeight, paletteId: body[9], objects };
    }

    private palette(body: Buffer): void {
        if (body.length < 2) return;
        // A copy: the pictures already read keep the colours they had.
        const colours = new Uint8Array(
            this.palettes.get(body[0]) ?? new Uint8Array(1024)
        );
        for (let at = 2; at + 5 <= body.length; at += 5) {
            const [red, green, blue] = rgb(
                body[at + 1],
                body[at + 2],
                body[at + 3],
                this.hd
            );
            colours.set([red, green, blue, body[at + 4]], body[at] * 4);
        }
        this.palettes.set(body[0], colours);
    }

    private object(body: Buffer): void {
        if (body.length < 4) return;
        const id = body.readUInt16BE(0);
        // The first piece of an object gives its size; the others follow it.
        if (body[3] & 0x80) {
            if (body.length < 11) return;
            const data = body.subarray(11);
            this.objects.set(id, {
                expected: body.readUIntBE(4, 3) - 4,
                width: body.readUInt16BE(7),
                height: body.readUInt16BE(9),
                parts: [data],
                length: data.length,
            });
            return;
        }
        const object = this.objects.get(id);
        if (!object || object.length >= object.expected) return;
        object.parts.push(body.subarray(4));
        object.length += body.length - 4;
    }

    private picture(composition: Composition): SubtitlePicture | null {
        const { planeWidth, planeHeight } = composition;
        const palette = this.palettes.get(composition.paletteId);
        const placed: Placed[] = [];
        for (const { id, x, y, crop } of composition.objects) {
            const object = this.objects.get(id);
            // Sent before the second the film was started at: unknown here.
            if (!object || !isDrawableSize(object.width, object.height))
                continue;
            const cropX = Math.min(crop?.x ?? 0, object.width);
            const cropY = Math.min(crop?.y ?? 0, object.height);
            const width = Math.min(
                crop?.width ?? object.width,
                object.width - cropX
            );
            const height = Math.min(
                crop?.height ?? object.height,
                object.height - cropY
            );
            if (width > 0 && height > 0)
                placed.push({ object, x, y, cropX, cropY, width, height });
        }
        if (!palette || placed.length === 0) return null;
        const left = Math.min(...placed.map(({ x }) => x));
        const top = Math.min(...placed.map(({ y }) => y));
        const width =
            Math.max(...placed.map((item) => item.x + item.width)) - left;
        const height =
            Math.max(...placed.map((item) => item.y + item.height)) - top;
        if (!isDrawableSize(width, height)) return null;
        return {
            planeWidth,
            planeHeight,
            x: left,
            y: top,
            width,
            height,
            bytes: placed.reduce(
                (sum, { object }) => sum + object.length,
                1024
            ),
            draw: () => draw(placed, palette, left, top, width, height),
        };
    }
}

function draw(
    placed: readonly Placed[],
    palette: Uint8Array,
    left: number,
    top: number,
    width: number,
    height: number
): IndexedPixels | null {
    const pixels = new Uint8Array(width * height);
    // Between two objects: a value that shows nothing.
    pixels.fill(clearValue(palette));
    for (const item of placed) {
        const { object } = item;
        const source = decodeRuns(
            Buffer.concat(object.parts),
            object.width,
            object.height
        );
        for (let line = 0; line < item.height; line++) {
            const from = (item.cropY + line) * object.width + item.cropX;
            pixels.set(
                source.subarray(from, from + item.width),
                (item.y - top + line) * width + item.x - left
            );
        }
    }
    return { width, height, pixels, palette };
}

/** A palette value that is fully clear; 255 is, on every disc seen. */
function clearValue(palette: Uint8Array): number {
    for (let i = 255; i >= 0; i--) if (palette[i * 4 + 3] === 0) return i;
    return 255;
}

/**
 * The lines of an object: a byte is one pixel; 0 then opens a run — of clear
 * pixels or of one colour, up to 16383 — or, twice, ends the line.
 */
function decodeRuns(data: Buffer, width: number, height: number): Uint8Array {
    const out = new Uint8Array(width * height).fill(255);
    let x = 0;
    let y = 0;
    let at = 0;
    while (at < data.length && y < height) {
        let colour = data[at++];
        let run = 1;
        if (colour === 0) {
            if (at >= data.length) break;
            const flags = data[at++];
            if (flags === 0) {
                x = 0;
                y += 1;
                continue;
            }
            run = flags & 0x3f;
            if (flags & 0x40) run = run * 256 + (data[at++] ?? 0);
            colour = flags & 0x80 ? (data[at++] ?? 0) : 0;
        }
        const from = y * width + Math.min(x, width);
        x += run;
        out.fill(colour, from, y * width + Math.min(x, width));
    }
    return out;
}

/** From limited range to full: red of V, green of U and V, blue of U. */
const HD_MATRIX = [1.792741, 0.213249, 0.532909, 2.112402] as const;
const SD_MATRIX = [1.596027, 0.391762, 0.812968, 2.017232] as const;

/** A disc's colour, by the matrix of its picture's size (BT.709, BT.601). */
function rgb(luma: number, cr: number, cb: number, hd: boolean): number[] {
    const [redV, greenU, greenV, blueU] = hd ? HD_MATRIX : SD_MATRIX;
    const y = 1.164384 * (luma - 16);
    const u = cb - 128;
    const v = cr - 128;
    return [y + redV * v, y - greenU * u - greenV * v, y + blueU * u].map(
        (value) => Math.max(0, Math.min(255, Math.round(value)))
    );
}
