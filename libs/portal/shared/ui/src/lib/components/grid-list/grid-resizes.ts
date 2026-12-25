import { GRID_REST_MS, GridRest } from './grid-held-rows';
import { gridLook, gridRowAt, GridRowsLayout } from './grid-near-rows';
import { gridTopLine } from './grid-top-title';
import { gridCards } from './grid-window';

type GridLook = Pick<GridRowsLayout, 'look' | 'columns'>;

/** The first title of the row at the top, its row so many px over the line. */
export interface GridTitleAtTop {
    readonly place: number;
    readonly above: number;
}

/** What the grid tells of its rows, and how it reads them again. */
export interface GridResized {
    /** The rows as drawn; null until they are read for this very page. */
    readonly drawn: () => GridRowsLayout | null;
    readonly titleAtTop: () => GridTitleAtTop | null;
    /** The place of each card on the page, in their order. */
    readonly cells: () => readonly { readonly at: number }[];
    readonly measure: () => void;
}

/** Null while the list is still below the line: nothing to hold. */
export function gridTitleAtTop(
    layout: GridRowsLayout | null,
    tops: readonly number[],
    scrollTop: number
): GridTitleAtTop | null {
    const y = layout ? scrollTop + layout.line - layout.gridOffset : 0;
    if (!layout || y <= 0) return null;
    const row = gridRowAt(tops, y);
    return { place: row * layout.columns, above: y - tops[row] };
}

/**
 * The look with the number of the columns for their width. They share the room
 * there is (`1fr`): one pixel more makes each of them wider, and every title
 * stays in its row.
 */
export function gridShape({ look, columns }: GridLook): string {
    return [columns, ...look.split('|').slice(1)].join('|');
}

/** Drawn as `before`, its columns only wider or narrower since. */
function isStretched(
    before: GridLook,
    host: HTMLElement,
    grid: HTMLElement
): boolean {
    const view = host.ownerDocument.defaultView;
    const cards = gridCards(grid);
    if (!view || !cards.length) return false;
    const now = gridLook(host, view.getComputedStyle(grid), cards);
    return now.look !== before.look && gridShape(now) === gridShape(before);
}

/**
 * Has the grid read again when its size, or its host's, is another.
 *
 * 5-FILMS-COLONNE-TIREE-A-COUP-F6: the column beside the grid dragged, at each
 * pixel the rows kept were dropped, every card measured again and the page
 * drawn anew: a frame of 38 to 69 ms on Films (25 Dec 2026). The browser
 * stretches the cards alone; they are read once it is over.
 *
 * Narrower cards are less tall: the rows above would take the title at the top
 * away (32px in the 4th row, for 40px), and the browser's scroll anchoring let
 * it go. It is noted before the first pixel, and held.
 */
export class GridResizes {
    private observer: ResizeObserver | null = null;
    private watched: HTMLElement | null = null;
    private stretched: ReturnType<typeof setTimeout> | undefined;
    private held: GridTitleAtTop | null = null;
    /** Where the list was put for it: anywhere else, a hand scrolled. */
    private heldAt = 0;

    constructor(
        private readonly host: HTMLElement,
        private readonly rest: GridRest,
        private readonly rows: GridResized
    ) {}

    watch(grid: HTMLElement | null): void {
        if (!grid || grid === this.watched) return;
        this.watched = grid;
        if (typeof ResizeObserver === 'undefined') return;
        this.observer ??= new ResizeObserver(() => this.resized());
        this.observer.observe(this.host);
        this.observer.observe(grid);
    }

    stop(): void {
        clearTimeout(this.stretched);
        this.observer?.disconnect();
    }

    /** The title held, to be put back once the rows are read; then no more. */
    release(): GridTitleAtTop | null {
        const { held } = this;
        this.held = null;
        return held;
    }

    /** Scrolled by a hand meanwhile: that title is let go. */
    scrolled(): void {
        if (Math.abs(this.host.scrollTop - this.heldAt) >= 1) this.held = null;
    }

    private resized(): void {
        clearTimeout(this.stretched);
        const { host, watched, rows } = this;
        const before = rows.drawn();
        if (before && watched && isStretched(before, host, watched)) {
            this.held ??= rows.titleAtTop();
            this.hold();
            // Nor does a row join: it would have them all read, each time.
            this.rest.moved();
            this.stretched = setTimeout(rows.measure, GRID_REST_MS);
        } else rows.measure();
    }

    /** One card's box read, just laid out: before the frame is painted. */
    private hold(): void {
        const { host, held, watched, rows } = this;
        if (!held || !watched) return;
        const at = rows.cells().findIndex((cell) => cell.at === held.place);
        const box = gridCards(watched)[at]?.getBoundingClientRect();
        const line = gridTopLine(host);
        if (box && line !== null) {
            const off = box.top + Math.min(held.above, box.height - 1) - line;
            if (Math.abs(off) >= 0.5) host.scrollTop += off;
        }
        this.heldAt = host.scrollTop;
    }
}
