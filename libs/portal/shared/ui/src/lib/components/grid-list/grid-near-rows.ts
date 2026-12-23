import { gridTopLine } from './grid-top-title';
import { countColumns, GRID_WINDOW_KILL_SWITCH_KEY } from './grid-window';

/**
 * 5-FICHE-QUITTEE-LISTE-REVIENT-F3 (Hugo, 22 Dec 2026: every answer of the
 * app as short as it can be): on the PC, Films and Series keep in the page
 * only the rows near the screen. Leaving a sheet built every card again, the
 * ones far above included: 300 of them after five screens.
 *
 * The TV shell has its own (`grid-window.ts`): one height for every row, so
 * every title there takes two lines. Here nothing may look different: a row
 * of short titles stays a line lower than the others, so each row keeps the
 * height it was drawn with, and two spacers stand for the rows not drawn.
 *
 * By touch too (APK-MOBILE.md, 3.28; Hugo, 22 Dec 2026, #316): on a phone the
 * same grid scrolls, and it kept every card gone past, their posters with
 * them. Its rows go further below the screen ({@link GRID_TOUCH_AHEAD_PX}).
 *
 * Kill switch, the TV's own: `localStorage['grid-list:windowing'] = 'off'`.
 */

/** Rows drawn past each edge of the screen, however tall: a screen, or these. */
export const GRID_NEAR_MIN_ROWS = 3;
/**
 * By touch, the rows drawn below the screen reach at least this far: a flick
 * goes faster than a wheel, and Chrome asks for a lazy picture up to 1250px
 * ahead, for a card on the page only. Above, whose posters were already
 * there, {@link GRID_NEAR_MIN_ROWS}.
 */
export const GRID_TOUCH_AHEAD_PX = 1_250;
/** As many row heights as are kept; past them, all are learnt again. */
const KEPT_HEIGHTS = 20_000;
/** The looks that change a card's height in the same columns. */
const LOOK_CLASSES = ['grid-list--rows', 'grid-list--posters-only'];

/** The grid as it is drawn. */
export interface GridRowsLayout {
    /** What the heights are true for: the columns drawn, the cards' look. */
    readonly look: string;
    readonly columns: number;
    readonly gap: number;
    /** Top of the first row within the scroll content. */
    readonly gridOffset: number;
    /** Visible height of the scroller; endless when the host does not scroll. */
    readonly viewportHeight: number;
    /** The line the cards scroll under, from the scroller's top. */
    readonly line: number;
}

/** The rows drawn: the first, and the one after the last. */
export interface NearRows {
    readonly start: number;
    readonly end: number;
}

/** Whether a finger scrolls this page: a phone, a tablet. */
export function isTouchPage(doc: Document | null): boolean {
    const touch = '(hover: none) and (pointer: coarse)';
    return !!doc?.defaultView?.matchMedia?.(touch)?.matches;
}

/**
 * Whether this page can keep the rows near the screen only: never with the
 * kill switch, nor by touch in a browser that does not hold its place itself
 * (no scroll anchoring in Safari, up to 26.5): a row drawn above, shorter
 * than guessed, would move the titles under the finger.
 */
export function canKeepNearRows(doc: Document | null): boolean {
    const view = doc?.defaultView;
    if (!view) return false;
    try {
        if (view.localStorage?.getItem(GRID_WINDOW_KILL_SWITCH_KEY) === 'off') {
            return false;
        }
    } catch {
        // No storage to read: no switch set.
    }
    return (
        !isTouchPage(doc) || !!view.CSS?.supports?.('overflow-anchor', 'auto')
    );
}

/** A title's key, the one its card shows (`data-catalog-focus-key`). */
export function gridItemKey(item: object | undefined): string {
    const keyed = item as Record<string, unknown> | undefined;
    return String(
        keyed?.['id'] ??
            keyed?.['stream_id'] ??
            keyed?.['series_id'] ??
            keyed?.['xtream_id'] ??
            keyed?.['movie_id'] ??
            ''
    );
}

/** A row by its first and last titles: another order, another row. */
export function gridRowName(
    items: readonly object[],
    start: number,
    columns: number
): string {
    const last = Math.min(items.length, start + columns) - 1;
    return `${gridItemKey(items[start])}|${gridItemKey(items[last])}`;
}

/**
 * The height each row was drawn with, past the page itself: back from a
 * sheet, the list is as tall as it was, to the pixel. A row never drawn
 * counts for the tallest seen in its layout, as nearly all are.
 */
export class GridRowHeights {
    private readonly heights = new Map<string, number>();
    private readonly tallest = new Map<string, number>();

    /** True when that row's height was not known, or was another one. */
    learn(look: string, row: string, height: number): boolean {
        const key = `${look}|${row}`;
        if (!(height > 0) || this.heights.get(key) === height) return false;
        if (this.heights.size >= KEPT_HEIGHTS) {
            this.heights.clear();
            this.tallest.clear();
        }
        this.heights.set(key, height);
        this.guess(look, height);
        return true;
    }

    /** A height seen there, whose row is not whole; true when it is the tallest. */
    guess(look: string, height: number): boolean {
        if (!(height > (this.tallest.get(look) ?? 0))) return false;
        this.tallest.set(look, height);
        return true;
    }

    of(look: string, row: string): number {
        return (
            this.heights.get(`${look}|${row}`) ?? this.tallest.get(look) ?? 0
        );
    }
}

/**
 * The top of each row, from the first one's; one value more, where a row
 * after the last would be.
 */
export function gridRowTops(
    items: readonly object[],
    layout: GridRowsLayout,
    heights: GridRowHeights
): readonly number[] {
    const tops = [0];
    let top = 0;
    for (let at = 0; at < items.length; at += layout.columns) {
        const row = gridRowName(items, at, layout.columns);
        top += heights.of(layout.look, row) + layout.gap;
        tops.push(top);
    }
    return tops;
}

/** The row at that height, its gap below it included; the nearest past the ends. */
export function gridRowAt(tops: readonly number[], y: number): number {
    let low = 0;
    let high = Math.max(0, tops.length - 2);
    while (low < high) {
        const middle = (low + high + 1) >> 1;
        if (tops[middle] <= y) low = middle;
        else high = middle - 1;
    }
    return low;
}

/**
 * The rows on screen, and a screen more on each side; `kept`, the row that
 * holds the focus, stays drawn with all that parts it from them: the next
 * Tab goes where it would with every card there. By `touch`, more below and
 * less above ({@link GRID_TOUCH_AHEAD_PX}).
 */
export function nearGridRows(
    tops: readonly number[],
    y: number,
    viewportHeight: number,
    kept: number | null = null,
    touch = false
): NearRows {
    const rows = tops.length - 1;
    if (rows <= 0 || !Number.isFinite(viewportHeight)) {
        return { start: 0, end: Math.max(0, rows) };
    }
    const first = gridRowAt(tops, y);
    const last = gridRowAt(tops, y + viewportHeight);
    const above = touch ? 0 : viewportHeight;
    const below = touch
        ? Math.max(viewportHeight, GRID_TOUCH_AHEAD_PX)
        : viewportHeight;
    let start = Math.min(
        gridRowAt(tops, y - above),
        first - GRID_NEAR_MIN_ROWS
    );
    let end = Math.max(
        gridRowAt(tops, y + viewportHeight + below),
        last + GRID_NEAR_MIN_ROWS
    );
    if (kept !== null && kept < rows) {
        start = Math.min(start, kept);
        end = Math.max(end, kept);
    }
    return { start: Math.max(0, start), end: Math.min(rows, end + 1) };
}

/**
 * The two spacers' heights: the rows they stand for with the gaps between
 * them. The grid puts its own gap between a spacer and the cards.
 */
export function gridSpacers(
    tops: readonly number[],
    gap: number,
    { start, end }: NearRows
): { readonly topPx: number; readonly bottomPx: number } {
    const rows = tops.length - 1;
    return {
        topPx: start > 0 ? tops[start] - gap : 0,
        bottomPx: end < rows ? tops[rows] - gap - tops[end] : 0,
    };
}

/** Top of the grid's first row within the scroll content. */
export function gridOffsetIn(host: HTMLElement, grid: HTMLElement): number {
    const hostTop = host.getBoundingClientRect().top + host.clientTop;
    return grid.getBoundingClientRect().top - hostTop + host.scrollTop;
}

/**
 * The grid as drawn, and the height of each of its rows (the spacers' too),
 * read once from its computed style: a hovered card is lifted, its row is
 * not. Null without a box to measure (no card, a hidden page).
 */
export function readGridRows(
    host: HTMLElement,
    grid: HTMLElement
): { layout: GridRowsLayout; tracks: readonly number[] } | null {
    const view = host.ownerDocument.defaultView;
    const cards = grid.querySelectorAll<HTMLElement>(':scope > mat-card');
    if (!view || !(cards[0]?.offsetHeight > 0)) return null;
    const style = view.getComputedStyle(grid);
    const rows = style.gridTemplateRows?.trim().split(/\s+/) ?? [];
    const hostTop = host.getBoundingClientRect().top + host.clientTop;
    const line = gridTopLine(host);
    return {
        layout: {
            look: [
                style.gridTemplateColumns,
                ...LOOK_CLASSES.filter((name) => host.classList.contains(name)),
            ].join('|'),
            columns: countColumns(style.gridTemplateColumns, cards),
            gap: Number.parseFloat(style.rowGap) || 0,
            gridOffset: gridOffsetIn(host, grid),
            viewportHeight:
                line === null ? Number.POSITIVE_INFINITY : host.clientHeight,
            line: line === null ? 0 : line - hostTop,
        },
        // Chromium writes a spacer of a million pixels « 1e+06px ».
        tracks: rows.every((row) => /^[\d.]+(e\+\d+)?px$/.test(row))
            ? rows.map((row) => Number.parseFloat(row))
            : [],
    };
}

export function sameGridRowsLayout(
    a: GridRowsLayout | null,
    b: GridRowsLayout | null
): boolean {
    return (
        a === b ||
        (!!a &&
            !!b &&
            a.look === b.look &&
            a.columns === b.columns &&
            a.gap === b.gap &&
            a.gridOffset === b.gridOffset &&
            a.viewportHeight === b.viewportHeight &&
            a.line === b.line)
    );
}
