/**
 * The startup intro's frame is drawn on the compositor (adapted from the old
 * Aurora, decision D781).
 *
 * The frame of the logo's screen used to be traced with `stroke-dashoffset`,
 * which Chromium paints on the main thread every frame; while the app boots
 * under the intro, that thread is busy and the stroke advanced in jerks. The
 * stroke is instead drawn whole from the start and **uncovered**: nine masks
 * the colour of the night, one per side and one per corner, move away with
 * `transform`, which the compositor animates on its own. A side slides along
 * itself; a corner turns around the centre of its arc, so the end of the
 * stroke stays cut square, as the dashed stroke was.
 *
 * Everything is in logo units (its 256 grid); the masks' layer is scaled to the
 * logo. Pure: no DOM, so `intro-trace.spec.ts` checks the geometry.
 */

/** The stroke starts drawing, in seconds from the start of the intro. */
export const TRACE_START = 0.05;
/** The stroke is complete: the last mask has left its window. */
export const TRACE_END = 0.72;

/** Half the stroke width (`stroke-width: 24` of the frame path). */
export const HALF = 12;
/** The radius of the stroke's corners, at the middle of its width (`A42 42`). */
export const RADIUS = 42;
/** How far a mask overhangs the stroke across: anti-aliasing never shows. */
const MARGIN = 2;
/**
 * What two neighbouring masks share along the stroke: two anti-aliased edges
 * at the same place would let a thread of light through.
 */
export const OVERLAP = 2;
/**
 * The path the stroke's end travels in a corner while a side passes over its
 * overlap: the side after a corner starts moving when the end enters its
 * overlap by the inner edge; the side before a corner leaves when the end has
 * left it by the outer edge. It never hides what the corner uncovers.
 */
const ENTER = RADIUS * Math.asin(OVERLAP / (RADIUS - HALF));
const LEAVE = RADIUS * Math.asin(OVERLAP / (RADIUS + HALF));
/** How far a corner keeps turning after its arc, while the next side clears its overlap. */
const LEAD_DEG = 5;
/** The radius of the half-plane that turns in a corner. */
const CORNER_MASK = 60;
/** Keyframes per mask, evenly spaced in its time. */
const FRAMES = 24;

/** `cubic-bezier(x1, y1, x2, y2)` evaluated in JS: the value at time fraction `x`. */
export function cubicBezier(
    x1: number,
    y1: number,
    x2: number,
    y2: number
): (x: number) => number {
    const f = (a: number, b: number, t: number): number =>
        3 * a * t * (1 - t) * (1 - t) + 3 * b * t * t * (1 - t) + t * t * t;
    return (x: number): number => {
        if (x <= 0) return 0;
        if (x >= 1) return 1;
        let low = 0;
        let high = 1;
        let t = x;
        for (let i = 0; i < 32; i++) {
            t = (low + high) / 2;
            if (f(x1, x2, t) < x) low = t;
            else high = t;
        }
        return f(y1, y2, t);
    };
}

/** The stroke's gesture, `cubic-bezier(.65, 0, .35, 1)`. */
const gesture = cubicBezier(0.65, 0, 0.35, 1);

/**
 * The end of the stroke at fraction `x` of the trace, as a share of its length:
 * what `stroke-dashoffset` did from 1.02 to 0 on a "1 2" dash of length 1.
 * Negative while nothing shows yet.
 */
function strokeEnd(x: number): number {
    return 1.02 * gesture(Math.min(1, Math.max(0, x))) - 0.02;
}

/** The share of the stroke drawn at fraction `x` of the trace (0 to 1). */
export function drawnShare(x: number): number {
    return Math.min(1, Math.max(0, strokeEnd(x)));
}

/** The trace fraction at which the end reaches `p` (the smallest); 1 if never. */
function when(p: number): number {
    let low = 0;
    let high = 1;
    for (let i = 0; i < 40; i++) {
        const mid = (low + high) / 2;
        if (strokeEnd(mid) < p) low = mid;
        else high = mid;
    }
    return high;
}

type Point = readonly [number, number];
/** A piece of the stroke: a side (`from` → `to`), or a quarter circle around `centre`, from angle `start` (degrees, clockwise, 0 = right). */
export type StrokePiece =
    | { side: true; from: Point; to: Point }
    | { side: false; centre: Point; start: number };

/** The frame path, in order: from the middle of the top edge, clockwise. */
export const PIECES: readonly StrokePiece[] = [
    { side: true, from: [128, 44], to: [186, 44] },
    { side: false, centre: [186, 86], start: -90 },
    { side: true, from: [228, 86], to: [228, 166] },
    { side: false, centre: [186, 166], start: 0 },
    { side: true, from: [186, 208], to: [70, 208] },
    { side: false, centre: [70, 166], start: 90 },
    { side: true, from: [28, 166], to: [28, 86] },
    { side: false, centre: [70, 86], start: 180 },
    { side: true, from: [70, 44], to: [128, 44] },
];

/** The frame path itself, the same geometry as `PIECES`. */
export const FRAME_PATH =
    'M128 44 H186 A42 42 0 0 1 228 86 V166 A42 42 0 0 1 186 208 H70 A42 42 0 0 1 28 166 V86 A42 42 0 0 1 70 44 Z';

/** A piece's length at the middle of the stroke. */
export const pieceLength = (piece: StrokePiece): number =>
    piece.side
        ? Math.hypot(piece.to[0] - piece.from[0], piece.to[1] - piece.from[1])
        : (Math.PI * RADIUS) / 2;

/** A box, in logo units. */
export interface IntroBox {
    x: number;
    y: number;
    w: number;
    h: number;
}

/** A mask: the window that bounds it (still, `overflow: hidden`), itself, and its motion. */
export interface IntroMask {
    window: IntroBox;
    /** Its place, in logo units (not inside the window). */
    mask: IntroBox;
    /** The point a corner mask turns around, inside its own box. */
    origin: string;
    frames: Keyframe[];
    /** When it moves away, in seconds from the start of the intro. */
    start: number;
    duration: number;
}

/** A side's box, widened by the margin across and by the overlap along, except at the end of the last one. */
function sideBox(from: Point, to: Point, last: boolean): IntroBox {
    const horizontal = from[1] === to[1];
    const before = OVERLAP;
    const after = last ? 0 : OVERLAP;
    const sign = horizontal
        ? Math.sign(to[0] - from[0])
        : Math.sign(to[1] - from[1]);
    const l0 = (horizontal ? from[0] : from[1]) - sign * before;
    const l1 = (horizontal ? to[0] : to[1]) + sign * after;
    const across = horizontal ? from[1] : from[0];
    const low = Math.min(l0, l1);
    const length = Math.abs(l1 - l0);
    const thickness = 2 * (HALF + MARGIN);
    return horizontal
        ? { x: low, y: across - HALF - MARGIN, w: length, h: thickness }
        : { x: across - HALF - MARGIN, y: low, w: thickness, h: length };
}

/** A corner's box: the quarter square its arc crosses, overhanging both neighbours by the overlap. */
function cornerBox(centre: Point, start: number): IntroBox {
    const middle = ((start + 45) * Math.PI) / 180;
    const outside = RADIUS + HALF + MARGIN;
    const x0 = Math.cos(middle) > 0 ? centre[0] - OVERLAP : centre[0] - outside;
    const y0 = Math.sin(middle) > 0 ? centre[1] - OVERLAP : centre[1] - outside;
    return { x: x0, y: y0, w: outside + OVERLAP, h: outside + OVERLAP };
}

const short = (v: number): string => String(Math.round(v * 1000) / 1000);
const clamp = (v: number, low: number, high: number): number =>
    Math.min(high, Math.max(low, v));

/** Where to put a mask's keyframes: evenly, plus `bends` (where its motion changes pace). */
function offsets(bends: number[]): number[] {
    const all = Array.from({ length: FRAMES + 1 }, (_, i) => i / FRAMES);
    for (const b of bends) {
        if (b > 0 && b < 1 && !all.some((o) => Math.abs(o - b) < 1e-6)) {
            all.push(b);
        }
    }
    return all.sort((a, b) => a - b);
}

/** The nine masks of the stroke, in the order of the path. */
export function strokeMasks(): IntroMask[] {
    const total = PIECES.reduce((sum, piece) => sum + pieceLength(piece), 0);
    const traceDuration = TRACE_END - TRACE_START;
    let done = 0;
    return PIECES.map((piece, n) => {
        const s0 = done;
        const length = pieceLength(piece);
        done += length;
        const s1 = done;
        // A mask moves while the end passes over what it covers: its piece
        // and the overlaps.
        const from = piece.side ? s0 - ENTER : s0;
        const to = piece.side ? s1 + LEAVE : s1 + OVERLAP;
        const xa = when(from / total);
        const xb = when(to / total);
        const at = (k: number): number => strokeEnd(xa + (xb - xa) * k) * total;
        const bend = (s: number): number =>
            xb - xa > 0 ? (when(s / total) - xa) / (xb - xa) : 1;
        const time = {
            start: TRACE_START + xa * traceDuration,
            duration: Math.max(0.001, (xb - xa) * traceDuration),
        };
        if (piece.side) {
            const box = sideBox(piece.from, piece.to, n === PIECES.length - 1);
            const dx = (piece.to[0] - piece.from[0]) / length;
            const dy = (piece.to[1] - piece.from[1]) / length;
            const edge = (p: number): number =>
                p < s0
                    ? -OVERLAP * Math.min(1, (s0 - p) / ENTER)
                    : p > s1
                      ? length + OVERLAP * Math.min(1, (p - s1) / LEAVE)
                      : p - s0;
            // At rest the mask covers its window; at the end it has left it.
            const frames = offsets([bend(s0), bend(s1)]).map((k) => {
                const d = edge(at(k)) + OVERLAP;
                return {
                    transform: `translate(${short(dx * d)}px, ${short(dy * d)}px)`,
                    offset: k,
                };
            });
            return {
                window: box,
                mask: { ...box },
                origin: '50% 50%',
                frames,
                ...time,
            };
        }
        // A corner: the half-plane covering what is left of the arc, its edge
        // the radius through the stroke's end. Drawn for an arc that starts at
        // the top (the right half-plane), then turned to its own.
        const box = cornerBox(piece.centre, piece.start);
        const mask = {
            x: piece.centre[0],
            y: piece.centre[1] - CORNER_MASK,
            w: CORNER_MASK,
            h: 2 * CORNER_MASK,
        };
        const frames = offsets([bend(s1)]).map((k) => {
            const p = at(k);
            const angle =
                piece.start +
                90 * clamp((p - s0) / length, 0, 1) +
                LEAD_DEG * clamp((p - s1) / OVERLAP, 0, 1);
            return { transform: `rotate(${short(angle + 90)}deg)`, offset: k };
        });
        return {
            window: box,
            mask,
            origin: `0px ${CORNER_MASK}px`,
            frames,
            ...time,
        };
    });
}
