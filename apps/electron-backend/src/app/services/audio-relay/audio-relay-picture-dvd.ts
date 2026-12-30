import {
    isDrawableSize,
    type IndexedPixels,
    type ShownPicture,
} from './audio-relay-picture';

/**
 * A DVD's subtitles (VobSub), packet by packet (idea 17). A packet holds one
 * whole picture of four colours and its orders: when it shows and goes, which
 * of the disc's sixteen colours it takes, how clear each is, and where it is.
 */

/** What the track's header says of every picture. */
export interface DvdSubtitleHeader {
    readonly planeWidth: number;
    readonly planeHeight: number;
    /** The disc's sixteen colours, red, green, blue; null when not given. */
    readonly colours: readonly (readonly number[])[] | null;
}

/** The orders' clock: 1024 ticks of 1/90000 s. */
const ORDER_SECONDS = 1024 / 90000;
/** Without the disc's colours: body, outline and the shade between. */
const PLAIN = [
    [0, 0, 0],
    [255, 255, 255],
    [0, 0, 0],
    [128, 128, 128],
] as const;

/** Reads `size: 720x576` and `palette: 000000, f0f0f0, …`. */
export function readDvdHeader(header: Buffer): DvdSubtitleHeader {
    const text = header.toString('latin1');
    const size = /^size:\s*(\d{2,5})x(\d{2,5})/m.exec(text);
    const colours = (/^palette:\s*(.+)$/m.exec(text)?.[1] ?? '')
        .split(',')
        .map((colour) => colour.trim())
        .filter((colour) => /^[0-9a-f]{6}$/i.test(colour))
        .map((colour) => {
            const value = parseInt(colour, 16);
            return [value >> 16, (value >> 8) & 255, value & 255];
        });
    return {
        planeWidth: size ? Number(size[1]) : 720,
        planeHeight: size ? Number(size[2]) : 576,
        colours: colours.length === 16 ? colours : null,
    };
}

interface Orders {
    start: number | null;
    end: number | null;
    colours: number[];
    alphas: number[];
    area: { x: number; y: number; width: number; height: number } | null;
    fields: [number, number] | null;
}

/**
 * The picture of the packet sent at `seconds`; null when it holds none that
 * can be read.
 */
export function readDvdSubtitle(
    packet: Buffer,
    seconds: number,
    header: DvdSubtitleHeader
): ShownPicture | null {
    if (packet.length < 4) return null;
    const orders = readOrders(packet, packet.readUInt16BE(2));
    const { area, fields } = orders;
    if (!area || !fields || !isDrawableSize(area.width, area.height))
        return null;
    // Never a pixel to see: some discs send one to clear the screen.
    if (orders.alphas.every((alpha) => alpha === 0)) return null;
    const start = orders.start ?? 0;
    const end = orders.end !== null && orders.end > start ? orders.end : null;
    return {
        startSeconds: seconds + start * ORDER_SECONDS,
        endSeconds: end === null ? null : seconds + end * ORDER_SECONDS,
        picture: {
            planeWidth: header.planeWidth,
            planeHeight: header.planeHeight,
            ...area,
            bytes: packet.length,
            draw: () => draw(packet, header, orders, area, fields),
        },
    };
}

function readOrders(packet: Buffer, first: number): Orders {
    const orders: Orders = {
        start: null,
        end: null,
        colours: [0, 1, 2, 3],
        alphas: [0, 0, 0, 0],
        area: null,
        fields: null,
    };
    let at = first;
    // Each group gives where the next is; the last one gives itself.
    for (let groups = 0; groups < 64 && at + 4 <= packet.length; groups++) {
        const date = packet.readUInt16BE(at);
        const next = packet.readUInt16BE(at + 2);
        readGroup(packet, at + 4, date, orders);
        if (next <= at) break;
        at = next;
    }
    return orders;
}

/** The two bytes of a colour or alpha order: values 3, 2, 1, 0. */
function four(packet: Buffer, at: number): number[] {
    return [
        packet[at + 1] & 15,
        packet[at + 1] >> 4,
        packet[at] & 15,
        packet[at] >> 4,
    ];
}

const ORDER_BYTES: Readonly<Record<number, number>> = {
    0: 0,
    1: 0,
    2: 0,
    3: 2,
    4: 2,
    5: 6,
    6: 4,
};

function readGroup(
    packet: Buffer,
    from: number,
    date: number,
    orders: Orders
): void {
    let at = from;
    while (at < packet.length) {
        const order = packet[at++];
        const length = ORDER_BYTES[order];
        // The end of the group (255), or an order that is not known.
        if (length === undefined || at + length > packet.length) return;
        if (order <= 1) orders.start ??= date;
        else if (order === 2) orders.end ??= date;
        else if (order === 3) {
            if (!seen(orders)) orders.colours = four(packet, at);
        } else if (order === 4) {
            // A fade: the picture as it is once it shows, never as it goes.
            if (!seen(orders)) orders.alphas = four(packet, at);
        } else if (order === 5) {
            const x = (packet[at] << 4) | (packet[at + 1] >> 4);
            const x2 = ((packet[at + 1] & 15) << 8) | packet[at + 2];
            const y = (packet[at + 3] << 4) | (packet[at + 4] >> 4);
            const y2 = ((packet[at + 4] & 15) << 8) | packet[at + 5];
            orders.area ??= { x, y, width: x2 - x + 1, height: y2 - y + 1 };
        } else {
            orders.fields ??= [
                packet.readUInt16BE(at),
                packet.readUInt16BE(at + 2),
            ];
        }
        at += length;
    }
}

/** A colour can be seen already: later orders are the picture going. */
function seen(orders: Orders): boolean {
    return orders.alphas.some((alpha) => alpha > 0);
}

function draw(
    packet: Buffer,
    header: DvdSubtitleHeader,
    orders: Orders,
    area: { width: number; height: number },
    fields: readonly [number, number]
): IndexedPixels {
    const { width, height } = area;
    const pixels = new Uint8Array(width * height);
    // The even lines, then the odd ones: each half has its own place.
    decodeField(packet, fields[0], pixels, width, height, 0);
    decodeField(packet, fields[1], pixels, width, height, 1);
    const palette = new Uint8Array(1024);
    for (let i = 0; i < 4; i++) {
        const colour = header.colours?.[orders.colours[i]] ?? PLAIN[i];
        palette.set([...colour, orders.alphas[i] * 17], i * 4);
    }
    return { width, height, pixels, palette };
}

/**
 * One half of the lines: runs of 1 to 4 half-bytes, the last two bits the
 * colour, the others the length — 0 for « to the end of the line ». A line
 * starts on a whole byte.
 */
function decodeField(
    packet: Buffer,
    from: number,
    pixels: Uint8Array,
    width: number,
    height: number,
    firstLine: number
): void {
    let half = from * 2;
    const last = packet.length * 2;
    const next = () => {
        const value = packet[half >> 1] ?? 0;
        half += 1;
        return half % 2 ? value >> 4 : value & 15;
    };
    for (let y = firstLine; y < height; y += 2) {
        let x = 0;
        while (x < width) {
            if (half >= last) return;
            let code = next();
            // Each longer code starts with the zeros of the shorter ones.
            for (let least = 4; code < least && least <= 64; least *= 4)
                code = (code << 4) | next();
            const run = code >> 2 || width - x;
            const end = Math.min(x + run, width);
            pixels.fill(code & 3, y * width + x, y * width + end);
            x = end;
        }
        if (half % 2) half += 1;
    }
}
