import { gridTopLine } from './grid-top-title';
import {
    countColumns,
    GRID_WINDOW_KILL_SWITCH_KEY,
    gridCards,
} from './grid-window';

/**
 * 5-FICHE-QUITTEE-LISTE-REVIENT-F3 (Hugo, 22 Dec 2026: every answer of the
 * app as short as it can be): on the PC, Films and Series come back with only
 * the rows near the screen. Leaving a sheet built every card again, the ones
 * far above included: 300 of them after five screens. The others join them
 * while the list rests (`grid-held-rows.ts`).
 *
 * The TV shell has its own (`grid-window.ts`): one height for every row, so
 * every title there takes two lines. Here nothing may look different: a row
 * of short titles stays a line lower than the others, so each row keeps the
 * height it was drawn with, and spacers stand for the rows not drawn.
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

/** What the page shows: its cards, in one part or two, and the spacers. */
export interface GridRowsWindow {
    /** The cards of each part, by their places in the list. */
    readonly parts: readonly NearRows[];
    /** The spacer before each part, then the one after the last; 0: none. */
    readonly spacers: readonly number[];
    /** The row of the grid the spacer between two parts stands on. */
    readonly middleRow: number;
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

    /**
     * The `tracks` read for the rows `drawn`, spacers included. True when one
     * of them is news; null when they are not those rows.
     */
    learnRows(
        { look, columns }: GridRowsLayout,
        tracks: readonly number[],
        drawn: { items: readonly object[]; window: GridRowsWindow }
    ): boolean | null {
        const { items } = drawn;
        const { parts, spacers } = drawn.window;
        const rows = parts.reduce(
            (sum, { start, end }) => sum + Math.ceil((end - start) / columns),
            spacers.filter((px) => px > 0).length
        );
        if (tracks.length !== rows) return null;
        let news = false;
        let row = 0;
        for (const [part, { start, end }] of parts.entries()) {
            if (spacers[part] > 0) row++;
            for (let at = start; at < end; at += columns) {
                const height = tracks[row++];
                // Other columns: the cards there are no whole rows.
                const isRow =
                    start % columns === 0 &&
                    Math.min(items.length, at + columns) <= end;
                const told = isRow
                    ? this.learn(look, gridRowName(items, at, columns), height)
                    : this.guess(look, height);
                news ||= told;
            }
        }
        return news;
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

/** The rows on screen, even in part: all of them without a height to fill. */
export function screenGridRows(
    tops: readonly number[],
    y: number,
    viewportHeight: number
): NearRows {
    const rows = Math.max(0, tops.length - 1);
    if (!rows || !Number.isFinite(viewportHeight))
        return { start: 0, end: rows };
    return {
        start: gridRowAt(tops, y),
        end: gridRowAt(tops, y + viewportHeight) + 1,
    };
}

/**
 * The rows on screen, and a screen more on each side. By `touch`, more below
 * and less above ({@link GRID_TOUCH_AHEAD_PX}).
 */
export function nearGridRows(
    tops: readonly number[],
    y: number,
    viewportHeight: number,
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
    const start = Math.min(
        gridRowAt(tops, y - above),
        first - GRID_NEAR_MIN_ROWS
    );
    const end = Math.max(
        gridRowAt(tops, y + viewportHeight + below),
        last + GRID_NEAR_MIN_ROWS
    );
    return { start: Math.max(0, start), end: Math.min(rows, end + 1) };
}

/**
 * Those rows (`near`), and `kept`, the row that holds the focus, with one on
 * each side: the next Tab goes where it would with every card there. Two
 * parts when rows part them, and never those rows: back from a sheet the
 * focus is on its card, and the wheel up built 200 cards without dropping
 * one, its pictures up to twice as long (23 Dec 2026).
 */
export function drawnGridRows(
    near: NearRows,
    kept: number | null,
    rows: number
): readonly NearRows[] {
    if (kept === null || kept >= rows) return [near];
    const own = { start: Math.max(0, kept - 1), end: Math.min(rows, kept + 2) };
    if (own.end < near.start) return [own, near];
    if (near.end < own.start) return [near, own];
    return [
        {
            start: Math.min(near.start, own.start),
            end: Math.max(near.end, own.end),
        },
    ];
}

/**
 * The spacers' heights, one before each part and one after the last: the
 * rows each stands for with the gaps between them. The grid puts its own gap
 * between a spacer and the cards.
 */
export function gridSpacers(
    tops: readonly number[],
    gap: number,
    parts: readonly NearRows[]
): readonly number[] {
    const starts = [...parts.map(({ start }) => start), tops.length - 1];
    const ends = [0, ...parts.map(({ end }) => end)];
    return starts.map((start, at) =>
        start > ends[at] ? tops[start] - gap - tops[ends[at]] : 0
    );
}

export function sameGridRows(a: GridRowsWindow, b: GridRowsWindow): boolean {
    return (
        a === b ||
        (a.middleRow === b.middleRow &&
            a.parts.length === b.parts.length &&
            a.parts.every(
                ({ start, end }, at) =>
                    start === b.parts[at].start && end === b.parts[at].end
            ) &&
            a.spacers.every((px, at) => px === b.spacers[at]))
    );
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
    const cards = gridCards(grid);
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

/**
 * 5-FILMS-RETOUR-GRILLE-DEJA-CONNUE-F3 (Hugo, 25 Dec 2026: what takes more
 * than 80 ms, as short as it can be). A page made anew drew one card and had
 * the browser lay the whole page out for it, only to learn its columns, then
 * lay it out again with the rows: 7 to 18 ms of every way back to Films. The
 * layout the last page had is taken instead, and read again once the rows are
 * drawn: a wrong one costs one more draw, as a window made wider does.
 */
export class LastGridLayout {
    private last: {
        readonly drawnFor: string;
        readonly layout: GridRowsLayout;
    } | null = null;

    keep(host: HTMLElement, layout: GridRowsLayout): void {
        this.last = { drawnFor: this.of(host), layout };
    }

    /** Null in another window size, cover size or look than the last one. */
    take(host: HTMLElement): GridRowsLayout | null {
        return this.last?.drawnFor === this.of(host) ? this.last.layout : null;
    }

    /**
     * What the columns come from, read without laying the page out. A grid
     * drawn ahead of the click (`grid-rehearsal.ts`) is no page: its box has
     * its own width.
     */
    private of(host: HTMLElement): string {
        const { ownerDocument, classList } = host;
        const view = ownerDocument.defaultView;
        return [
            view?.outerWidth,
            view?.outerHeight,
            view?.devicePixelRatio,
            ownerDocument.documentElement.dataset['coverSize'],
            !!host.closest('[data-rehearsal]'),
            ...LOOK_CLASSES.filter((name) => classList.contains(name)),
        ].join('|');
    }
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
