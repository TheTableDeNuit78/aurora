import { crc32, deflate } from 'node:zlib';

/**
 * A subtitle that is a picture (idea 17), as the relay keeps it: where it goes
 * on the film, and how to draw it — once the page asks for it. A film may hold
 * sixteen such tracks and one shows: nothing is drawn ahead of need.
 */
export interface SubtitlePicture {
    /** The plane its place is counted on: 1920 × 1080, 720 × 576… */
    readonly planeWidth: number;
    readonly planeHeight: number;
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
    /** The bytes this keeps alive, for the relay's limit. */
    readonly bytes: number;
    /** Its pixels, or null when they cannot be read. */
    readonly draw: () => IndexedPixels | null;
}

/** What the screen shows from a second of the film on. */
export interface ShownPicture {
    readonly startSeconds: number;
    /** Null: until the next one of its track. */
    readonly endSeconds: number | null;
    /** Null: nothing any more. */
    readonly picture: SubtitlePicture | null;
}

/** One byte a pixel, and what each value looks like: red, green, blue, alpha. */
export interface IndexedPixels {
    readonly width: number;
    readonly height: number;
    readonly pixels: Uint8Array;
    /** 256 × 4 bytes. */
    readonly palette: Uint8Array;
}

/** No subtitle is larger; a damaged size would ask for gigabytes. */
const MAX_SIDE = 8192;
const MAX_PIXELS = 4096 * 2304;

/** Whether a picture of this size can be drawn. */
export function isDrawableSize(width: number, height: number): boolean {
    return (
        width > 0 &&
        height > 0 &&
        width <= MAX_SIDE &&
        height <= MAX_SIDE &&
        width * height <= MAX_PIXELS
    );
}

const SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

function chunk(type: string, data: Buffer): Buffer {
    const out = Buffer.alloc(data.length + 12);
    out.writeUInt32BE(data.length, 0);
    out.write(type, 4, 'latin1');
    data.copy(out, 8);
    out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
    return out;
}

/**
 * The picture as a PNG of 256 colours: a quarter of the bytes of a full-colour
 * one to compress, and nothing lost — a subtitle never has more. Compressed on
 * a thread of node's own, never on the main process's.
 */
export function encodePng(picture: IndexedPixels): Promise<Buffer> {
    const { width, height, pixels, palette } = picture;
    const head = Buffer.alloc(13);
    head.writeUInt32BE(width, 0);
    head.writeUInt32BE(height, 4);
    // 8 bits a pixel, of a palette.
    head.set([8, 3, 0, 0, 0], 8);
    const colours = Buffer.alloc(256 * 3);
    const alphas = Buffer.alloc(256);
    for (let i = 0; i < 256; i++) {
        colours.set(palette.subarray(i * 4, i * 4 + 3), i * 3);
        alphas[i] = palette[i * 4 + 3];
    }
    // One « no filter » byte before each line.
    const lines = Buffer.alloc((width + 1) * height);
    for (let y = 0; y < height; y++) {
        lines.set(
            pixels.subarray(y * width, (y + 1) * width),
            y * (width + 1) + 1
        );
    }
    return new Promise((resolve, reject) => {
        deflate(lines, { level: 3 }, (error, data) => {
            if (error) {
                reject(error);
                return;
            }
            resolve(
                Buffer.concat([
                    SIGNATURE,
                    chunk('IHDR', head),
                    chunk('PLTE', colours),
                    chunk('tRNS', alphas),
                    chunk('IDAT', data),
                    chunk('IEND', Buffer.alloc(0)),
                ])
            );
        });
    });
}
