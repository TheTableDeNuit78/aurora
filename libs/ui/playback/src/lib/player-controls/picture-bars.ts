/**
 * Idea 3 (Hugo, 22 Dec 2026 at 17:40): the black bars drawn inside a film's
 * own picture, read in one still of it, so « Enlarged » cuts them and nothing
 * more. A still that does not tell — a dark scene, too much drawn over it —
 * gives null, never a guess.
 */

/** Four bytes a pixel, the colours in the first three, in any order. */
export interface PictureStill {
    readonly data: ArrayLike<number>;
    readonly width: number;
    readonly height: number;
}

/** A place on the still, in shares of its size (0 to 1). */
export interface PicturePlace {
    readonly left: number;
    readonly top: number;
    readonly right: number;
    readonly bottom: number;
}

/** What is drawn over the picture on the still. */
export interface PictureOver {
    readonly hidden: ReadonlyArray<PicturePlace>;
    /** The share of the picture's light left at a height (0 top, 1 bottom). */
    readonly light: (at: number) => number;
}

export interface PictureBars {
    /** The bar above, and the one below: a share of the picture's height. */
    readonly height: number;
    /** The bar on the left, and the one on the right: of its width. */
    readonly width: number;
}

/** The bars measured; null: it does not tell; `keep`: nothing to change. */
export type PictureBarsAnswer = PictureBars | 'keep' | null;

type Side = 'top' | 'bottom' | 'left' | 'right';

const NOTHING_OVER: PictureOver = { hidden: [], light: () => 1 };

/** Over it (of 255), a pixel belongs to the film: a bar's own noise is less. */
const LIT = 24;
/** The lines of a side that may be lit outside its edge: specks. */
const STRAY = 0.01;
/** How deep an edge may spread: compression softens it by a few pixels. */
const SOFT = 0.01;
/** The part of a side to read free of anything drawn over it. */
const READABLE = 0.25;
/** The part of those lines that must start on the same edge. */
const AGREE = 0.25;
/** Two facing bars this close are the same bar; under it, no bar shows. */
const SAME = 0.01;

/** Whether cutting them changes anything one can see. */
export function hasPictureBars(bars: PictureBars): boolean {
    return bars.height > SAME || bars.width > SAME;
}

/** The two bars of each axis, or null when the still does not tell. */
export function measurePictureBars(
    still: PictureStill,
    over: PictureOver = NOTHING_OVER
): PictureBars | null {
    const lit = Array.from(
        { length: still.height },
        (_, y) => LIT * over.light((y + 0.5) / still.height)
    );
    const edge = (side: Side) => edgeOf(still, lit, side, over.hidden);
    const tall = facing(edge('top'), edge('bottom'));
    if (tall === null) {
        return null;
    }
    const wide = facing(edge('left'), edge('right'));
    if (wide === null) {
        // Bars above and below are proof enough of a film that has its width.
        return tall > SAME ? { height: tall, width: 0 } : null;
    }
    return { height: tall, width: wide };
}

/**
 * One bar for two facing sides. Drawn by the same hand, they match; when they
 * do not, the film is dark on the deeper side: the other one tells the bar.
 */
function facing(a: number | null, b: number | null): number | null {
    if (a === null || b === null) {
        return a ?? b;
    }
    return Math.abs(a - b) <= SAME ? Math.max(a, b) : Math.min(a, b);
}

/** How deep the bar of a side goes, or null when its lines do not agree. */
function edgeOf(
    still: PictureStill,
    lit: ReadonlyArray<number>,
    side: Side,
    hidden: ReadonlyArray<PicturePlace>
): number | null {
    const upright = side === 'top' || side === 'bottom';
    const across = upright ? still.width : still.height;
    const deep = upright ? still.height : still.width;
    const starts: number[] = [];
    let read = 0;
    for (let line = 0; line < across; line++) {
        const at = (line + 0.5) / across;
        if (hidden.some((place) => hides(place, side, at))) {
            continue;
        }
        read++;
        const start = firstLit(still, lit, side, line, deep);
        if (start !== null) {
            starts.push(start);
        }
    }
    if (read < across * READABLE) {
        return null;
    }
    starts.sort((a, b) => a - b);
    const first = starts[Math.floor(read * STRAY)];
    if (first === undefined) {
        return null;
    }
    const edge = starts.filter((start) => start <= first + deep * SOFT);
    if (edge.length < read * AGREE) {
        return null;
    }
    // One pixel more than the bar: half of it may still show in that one.
    const bar = edge[Math.floor(edge.length / 2)];
    return bar === 0 ? 0 : (bar + 1) / deep;
}

/** Whether something drawn over the still hides a line on the way to its half. */
function hides(place: PicturePlace, side: Side, at: number): boolean {
    switch (side) {
        case 'top':
            return at >= place.left && at <= place.right && place.top < 0.5;
        case 'bottom':
            return at >= place.left && at <= place.right && place.bottom > 0.5;
        case 'left':
            return at >= place.top && at <= place.bottom && place.left < 0.5;
        case 'right':
            return at >= place.top && at <= place.bottom && place.right > 0.5;
    }
}

/** The first two lit pixels in a row from a side, up to the middle. */
function firstLit(
    { data, width, height }: PictureStill,
    lit: ReadonlyArray<number>,
    side: Side,
    line: number,
    deep: number
): number | null {
    let before = false;
    for (let step = 0; step < deep / 2; step++) {
        const x =
            side === 'left' ? step : side === 'right' ? width - 1 - step : line;
        const y =
            side === 'top'
                ? step
                : side === 'bottom'
                  ? height - 1 - step
                  : line;
        const pixel = (y * width + x) * 4;
        const shows =
            data[pixel] > lit[y] ||
            data[pixel + 1] > lit[y] ||
            data[pixel + 2] > lit[y];
        if (shows && before) {
            return step - 1;
        }
        before = shows;
    }
    return null;
}
