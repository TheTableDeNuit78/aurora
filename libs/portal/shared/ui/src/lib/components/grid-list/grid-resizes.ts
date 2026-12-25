import { GRID_REST_MS, GridRest } from './grid-held-rows';
import {
    gridLook,
    gridRowAt,
    GridRowsLayout,
    GridRowsWindow,
} from './grid-near-rows';
import { gridTopLine, gridTopTitleCard } from './grid-top-title';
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
    readonly window: () => GridRowsWindow;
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

/**
 * Whether the browser alone, since `before`, puts each card where it will be:
 * wider or narrower in its row, or in other columns when every row is there
 * from the first. Below rows not drawn, a card would then be in a row that is
 * not its own. Never in a page made so much larger that the cards there end
 * before the screen does, in covers of another size (nothing is dragged), nor
 * without a box.
 */
function areCardsInPlace(
    before: GridLook,
    { parts, spacers }: GridRowsWindow,
    host: HTMLElement,
    grid: HTMLElement
): boolean {
    const view = host.ownerDocument.defaultView;
    const cards = gridCards(grid);
    if (!view || !cards.length) return false;
    const now = gridLook(host, view.getComputedStyle(grid), cards);
    const { columns } = before;
    if (now.look === before.look) return false;
    if (gridShape({ ...now, columns }) !== gridShape(before)) return false;
    const last = cards[cards.length - 1].getBoundingClientRect();
    if (!last.height) return false;
    const missing = spacers[spacers.length - 1] > 0;
    const { bottom } = host.getBoundingClientRect();
    if (missing && last.bottom < bottom) return false;
    return now.columns === columns || (parts.length === 1 && !parts[0].start);
}

/**
 * Has the grid read again when its size, or its host's, is another.
 *
 * 5-FILMS-COLONNE-TIREE-A-COUP-F6: the column beside the grid dragged, at each
 * pixel the rows kept were dropped, every card measured again and the page
 * drawn anew: a frame of 38 to 69 ms on Films (25 Dec 2026). The browser
 * places the cards alone; they are read once it is over.
 *
 * Narrower cards are less tall: the rows above would take the title at the top
 * away (32px in the 4th row, for 40px), and the browser's scroll anchoring let
 * it go. It is noted before the first pixel, and held.
 */
export class GridResizes {
    private observer: ResizeObserver | null = null;
    private watched: HTMLElement | null = null;
    /** Set while the cards wait to be read. */
    private waiting: ReturnType<typeof setTimeout> | null = null;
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
        if (this.waiting) clearTimeout(this.waiting);
        this.observer?.disconnect();
    }

    /**
     * The wait is over, the cards just read: the title to put back at the
     * top, if any. Null when nothing waited.
     */
    release(): { readonly title: GridTitleAtTop | null } | null {
        if (!this.waiting) return null;
        clearTimeout(this.waiting);
        this.waiting = null;
        return { title: this.held };
    }

    /**
     * Scrolled by a hand meanwhile: the title now there is the one held. Read
     * on the page, before the cards are: the heights known are still those of
     * before the drag. Near its end, a page less tall takes the list up with
     * it: no hand did, the title held stays.
     */
    scrolled(): void {
        const { host, watched, rows } = this;
        if (!this.waiting || !watched) return;
        const end = host.scrollHeight - host.clientHeight;
        this.heldAt = Math.min(this.heldAt, end);
        // The end is told in whole pixels: one of them is no move.
        if (Math.abs(host.scrollTop - this.heldAt) <= 1) return;
        this.heldAt = host.scrollTop;
        const card = gridTopTitleCard(host, watched);
        const cell = card && rows.cells()[gridCards(watched).indexOf(card)];
        const line = gridTopLine(host);
        this.held =
            cell && line !== null
                ? {
                      place: cell.at,
                      above: line - card.getBoundingClientRect().top,
                  }
                : null;
    }

    private resized(): void {
        const { host, watched, rows } = this;
        const before = rows.drawn();
        if (
            before &&
            watched &&
            areCardsInPlace(before, rows.window(), host, watched)
        ) {
            if (this.waiting) clearTimeout(this.waiting);
            else this.held = rows.titleAtTop();
            this.hold();
            // Nor does a row join: it would have them all read, each time.
            this.rest.moved();
            this.waiting = setTimeout(rows.measure, GRID_REST_MS);
        } else rows.measure();
    }

    /** One card's box read, just laid out: before the frame is painted. */
    private hold(): void {
        const { host, held, watched, rows } = this;
        const at = rows.cells().findIndex((cell) => cell.at === held?.place);
        const box = watched && gridCards(watched)[at]?.getBoundingClientRect();
        const line = gridTopLine(host);
        if (held && box && line !== null) {
            const off = box.top + Math.min(held.above, box.height - 1) - line;
            if (Math.abs(off) >= 0.5) host.scrollTop += off;
        }
        this.heldAt = host.scrollTop;
    }
}
