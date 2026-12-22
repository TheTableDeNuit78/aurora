/**
 * 4b-1 — where the PC's mini-player sits and how big it is
 * (`notes/maquettes-validees/mini.html`, frame 1, « Idée 2 »: the mini one
 * puts where one wants). Always in one of the four corners of the area under
 * the app's top bar, 28 px from its edges; 392 px wide by default, bottom
 * right (the old Aurora's place); its corner and its width are kept between
 * two sessions (the mock-up's « donnée neuve »), apart from the phone's box.
 */
export type MiniCorner =
    'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';

export interface MiniDesktopBox {
    readonly corner: MiniCorner;
    /** The outer width, its 1 px border included (mini.html:86). */
    readonly width: number;
}

/** The area under the app's top bar, in viewport pixels. */
export interface MiniArea {
    readonly left: number;
    readonly top: number;
    readonly width: number;
    readonly height: number;
}

export interface MiniRect {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
}

export const MINI_DESKTOP_STORAGE_KEY = 'aurora:mini-lecteur-pc';
export const MINI_DESKTOP_CORNERS: readonly MiniCorner[] = [
    'top-left',
    'top-right',
    'bottom-left',
    'bottom-right',
];
/** mini.html:86 (`.mini{width:392px}`). */
export const MINI_DESKTOP_WIDTH = 392;
/** The row under the picture keeps its four parts: ⏸, the time, ⤢, ✕. */
export const MINI_DESKTOP_MIN_WIDTH = 300;
/** Never more than this share of the area's width. */
export const MINI_DESKTOP_MAX_SHARE = 0.6;
/** mini.html:119-122 (`.i2-cible` at 28 px from the area's edges). */
export const MINI_DESKTOP_MARGIN = 28;
/** Between the mini and what it stands clear of (`clearMiniDesktopRect`). */
export const MINI_DESKTOP_BAR_GAP = 12;
/** mini.html:94 (`.cmd`: 10 px, a 36 px round, 10 px). */
export const MINI_DESKTOP_ROW = 56;
/** mini.html:86 (`border:1px`), top and bottom. */
const BORDERS = 2;

const DEFAULT_BOX: MiniDesktopBox = {
    corner: 'bottom-right',
    width: MINI_DESKTOP_WIDTH,
};

/** The picture's height: 16/9 inside the border (390 → 219.375 ≈ 220). */
export function miniDesktopPictureHeight(width: number): number {
    return ((width - BORDERS) * 9) / 16;
}

/** The whole mini: the picture, the row, the border (392 → 277.4 ≈ 278). */
export function miniDesktopHeight(width: number): number {
    return miniDesktopPictureHeight(width) + MINI_DESKTOP_ROW + BORDERS;
}

function within(value: number, low: number, high: number): number {
    return Math.min(Math.max(low, high), Math.max(low, value));
}

/** The widest mini the area holds, its margins kept. */
export function maxMiniDesktopWidth(area: MiniArea): number {
    const byWidth = Math.min(
        area.width * MINI_DESKTOP_MAX_SHARE,
        area.width - 2 * MINI_DESKTOP_MARGIN
    );
    const byHeight =
        ((area.height - 2 * MINI_DESKTOP_MARGIN - MINI_DESKTOP_ROW - BORDERS) *
            16) /
            9 +
        BORDERS;
    return Math.max(0, Math.min(byWidth, byHeight));
}

export function clampMiniDesktopWidth(width: number, area: MiniArea): number {
    const max = maxMiniDesktopWidth(area);
    return within(width, Math.min(MINI_DESKTOP_MIN_WIDTH, max), max);
}

export function clampMiniDesktopBox(
    box: MiniDesktopBox,
    area: MiniArea
): MiniDesktopBox {
    return {
        corner: box.corner,
        width: clampMiniDesktopWidth(box.width, area),
    };
}

function isLeft(corner: MiniCorner): boolean {
    return corner === 'top-left' || corner === 'bottom-left';
}

function isTop(corner: MiniCorner): boolean {
    return corner === 'top-left' || corner === 'top-right';
}

/** Where a mini of this width sits in this corner (its margins kept). */
export function miniDesktopRect(
    corner: MiniCorner,
    width: number,
    area: MiniArea
): MiniRect {
    const height = miniDesktopHeight(width);
    return {
        x: isLeft(corner)
            ? area.left + MINI_DESKTOP_MARGIN
            : area.left + area.width - MINI_DESKTOP_MARGIN - width,
        y: isTop(corner)
            ? area.top + MINI_DESKTOP_MARGIN
            : area.top + area.height - MINI_DESKTOP_MARGIN - height,
        width,
        height,
    };
}

/** A place read on the screen is right to a fraction of a pixel. */
const ROUNDING = 0.5;

/** How many of the boxes a mini at this height covers, `gap` px around it. */
function metBy(
    y: number,
    height: number,
    boxes: readonly MiniRect[],
    gap: number
): number {
    return boxes.filter(
        (box) =>
            box.y + box.height > y - gap + ROUNDING &&
            box.y < y + height + gap - ROUNDING
    ).length;
}

/**
 * Clear of what it must never cover (the Settings' save bar, which floats at
 * the bottom, the cards of their summary, a sheet's buttons): moved up or
 * down its own side, 12 px from them when there is room, never out of the
 * area. The nearest place to its rest that covers the least; its corner and
 * width stay what they were.
 */
export function clearMiniDesktopRect(
    rect: MiniRect,
    boxes: readonly MiniRect[],
    area: MiniArea
): MiniRect {
    const inWay = boxes.filter(
        (box) =>
            box.width > 0 &&
            box.height > 0 &&
            box.x + box.width > rect.x + ROUNDING &&
            box.x < rect.x + rect.width - ROUNDING
    );
    // Never lower than a bottom corner holds it (a top one comes down).
    const lowest = Math.max(
        rect.y,
        area.top + area.height - MINI_DESKTOP_MARGIN - rect.height
    );
    const places = [rect.y];
    for (const box of inWay) {
        const over = box.y - MINI_DESKTOP_BAR_GAP - rect.height;
        const under = box.y + box.height + MINI_DESKTOP_BAR_GAP;
        places.push(
            within(over, area.top, lowest),
            within(under, area.top, lowest)
        );
    }
    const [best] = places
        .map((y) => ({
            y,
            covered: metBy(y, rect.height, inWay, 0),
            close: metBy(y, rect.height, inWay, MINI_DESKTOP_BAR_GAP),
            away: Math.abs(y - rect.y),
        }))
        .sort(
            (a, b) =>
                a.covered - b.covered || a.close - b.close || a.away - b.away
        );
    return { ...rect, y: best.y };
}

/** The corner a mini dragged there would settle in: the nearest one. */
export function nearestMiniCorner(rect: MiniRect, area: MiniArea): MiniCorner {
    const middleX = rect.x + rect.width / 2;
    const middleY = rect.y + rect.height / 2;
    const left = middleX < area.left + area.width / 2;
    const top = middleY < area.top + area.height / 2;
    if (top) {
        return left ? 'top-left' : 'top-right';
    }
    return left ? 'bottom-left' : 'bottom-right';
}

/**
 * The grip sits in the corner facing the area's middle (mini.html:128, top
 * right while the mini goes bottom left): sizing keeps the settled corner
 * where it is and follows the pointer away from it, 16/9 kept.
 */
export function resizeMiniDesktopBox(
    start: MiniDesktopBox,
    dx: number,
    dy: number,
    area: MiniArea
): MiniDesktopBox {
    const outX = isLeft(start.corner) ? dx : -dx;
    const outY = ((isTop(start.corner) ? dy : -dy) * 16) / 9;
    const grow = Math.abs(outX) >= Math.abs(outY) ? outX : outY;
    return clampMiniDesktopBox(
        { corner: start.corner, width: start.width + grow },
        area
    );
}

function isCorner(value: unknown): value is MiniCorner {
    return (MINI_DESKTOP_CORNERS as readonly unknown[]).includes(value);
}

export function defaultMiniDesktopBox(area: MiniArea): MiniDesktopBox {
    return clampMiniDesktopBox(DEFAULT_BOX, area);
}

/** The kept box, or null when there is none or it cannot be read. */
export function readMiniDesktopBox(
    storage: Storage | null
): MiniDesktopBox | null {
    try {
        const raw = storage?.getItem(MINI_DESKTOP_STORAGE_KEY);
        const kept = raw
            ? (JSON.parse(raw) as Partial<
                  Record<keyof MiniDesktopBox, unknown>
              >)
            : null;
        return kept &&
            isCorner(kept.corner) &&
            typeof kept.width === 'number' &&
            isFinite(kept.width) &&
            kept.width > 0
            ? { corner: kept.corner, width: kept.width }
            : null;
    } catch {
        return null;
    }
}

export function saveMiniDesktopBox(
    storage: Storage | null,
    box: MiniDesktopBox
): void {
    try {
        storage?.setItem(
            MINI_DESKTOP_STORAGE_KEY,
            JSON.stringify({ corner: box.corner, width: Math.round(box.width) })
        );
    } catch {
        // Full or refused: the box lives until the app closes.
    }
}

/** The area under the app's top bar (the whole window when there is none). */
export function readMiniArea(doc: Document): MiniArea {
    const view = doc.defaultView;
    const width = view?.innerWidth ?? doc.documentElement.clientWidth;
    const height = view?.innerHeight ?? doc.documentElement.clientHeight;
    const bar = doc
        .querySelector('app-workspace-shell-header')
        ?.getBoundingClientRect();
    const top =
        bar && bar.height > 0 && bar.bottom > 0
            ? Math.min(bar.bottom, height)
            : 0;
    return { left: 0, top, width, height: height - top };
}
