import { gridRowAt, GridRowsLayout } from './grid-near-rows';
import { gridTopLine, gridTopTitleCard } from './grid-top-title';
import { countColumns, gridCards } from './grid-window';

/**
 * The first title of the row at the top, its row so many px over the line;
 * under it (less than none), when the line is between two rows.
 */
export interface GridTitleAtTop {
    readonly place: number;
    readonly above: number;
}

/** Null while the list is still below the line: nothing to hold. */
export function gridTitleAtTop(
    layout: GridRowsLayout | null,
    tops: readonly number[],
    scrollTop: number
): GridTitleAtTop | null {
    const y = layout ? scrollTop + layout.line - layout.gridOffset : 0;
    if (!layout || y <= 0) return null;
    const over = gridRowAt(tops, y);
    // Wholly over the line, that row is not seen: the next one is.
    const next = tops[over + 1] - layout.gap <= y && over + 2 < tops.length;
    const row = next ? over + 1 : over;
    return { place: row * layout.columns, above: y - tops[row] };
}

/**
 * The grid while the column beside it is dragged (`ColumnDrag`).
 *
 * 5-FILMS-COLONNE-TIREE-A-COUP-F6: at each pixel the rows kept were dropped,
 * every card measured again and the page drawn anew: a frame of 38 to 69 ms on
 * Films (25 Dec 2026). The browser places the cards alone. Kept there, the
 * hundreds of a list at rest were placed at each pixel too, and it was slower
 * still: those far from the screen leave when the column is taken, and come
 * back at rest. The others are measured once it is let go.
 *
 * Narrower cards are less tall: the rows above would take the title at the top
 * away. It is noted before the first pixel, and held where it is on the
 * screen. The line is noted with it, not read again: a header whose toolbar
 * wraps grows a row meanwhile, and tells it at rest (`catalog-header-line.ts`).
 */
export class GridColumnDrag {
    title: GridTitleAtTop | null = null;
    /** The line it was noted from, from the list's top. */
    line = 0;
    /** Where the list was put for it: anywhere else, a hand scrolled. */
    private putAt = 0;
    private dragged = false;

    constructor(
        private readonly host: HTMLElement,
        private readonly grid: () => HTMLElement | null,
        /** The place of each card on the page, in their order. */
        private readonly cells: () => readonly { readonly at: number }[]
    ) {}

    /** From the first pixel to the measure that follows the last. */
    get on(): boolean {
        return this.dragged;
    }

    /**
     * The browser's own scroll anchoring is off meanwhile. Asked what is under
     * the mouse between two frames, it lays the page out and scrolls to hold a
     * card, before the grid hears of its new size: taken for a hand, the first
     * title of the row was held instead, and the columns back left the list a
     * row too high (a slow machine, 25 Dec 2026).
     */
    set on(on: boolean) {
        if (on === this.dragged) return;
        this.dragged = on;
        this.host.style.overflowAnchor = on ? 'none' : '';
    }

    take(
        layout: GridRowsLayout,
        tops: readonly number[],
        scrollTop: number
    ): void {
        this.on = true;
        const top = gridTitleAtTop(layout, tops, scrollTop);
        const rowOf = (place: number) => Math.floor(place / layout.columns);
        // Let go in other columns, the title held may be the second of its
        // row. Still in the row at the top, it stays the one held: with the
        // first instead, the columns back would leave the list a row too high.
        const kept = this.title?.place ?? -1;
        this.title =
            top && rowOf(kept) === rowOf(top.place)
                ? { ...top, place: kept }
                : top;
        this.line = layout.line;
        this.put();
    }

    /** The list stands where the title held wants it. */
    put(): void {
        this.putAt = this.host.scrollTop;
    }

    /**
     * The title put back in its place, one card's box read: just laid out, and
     * before the frame is painted. False when the cards are to be measured all
     * the same: in other columns the rows not drawn are elsewhere.
     */
    holds(columns: number): boolean {
        const { host, title } = this;
        const cards = gridCards(this.grid());
        const boxAt = (at: number) => cards[at]?.getBoundingClientRect();
        if (!(boxAt(0)?.height > 0) || this.columns(cards) !== columns) {
            return false;
        }
        const box = boxAt(this.cells().findIndex((c) => c.at === title?.place));
        if (title && box) {
            const hidden = Math.min(title.above, box.height - 1);
            const off = box.top + hidden - this.hostTop() - this.line;
            if (Math.abs(off) >= 0.5) host.scrollTop += off;
        }
        this.put();
        return true;
    }

    /**
     * Scrolled by a hand meanwhile: the title now there is the one held. Read
     * on the page: the heights known are those of before the drag. Near its
     * end, a page less tall takes the list up with it: no hand did, the title
     * held stays.
     */
    scrolled(): void {
        const { host } = this;
        const grid = this.grid();
        if (!this.on || !grid) return;
        const end = host.scrollHeight - host.clientHeight;
        this.putAt = Math.min(this.putAt, end);
        // The end is told in whole pixels: one of them is no move.
        if (Math.abs(host.scrollTop - this.putAt) <= 1) return;
        this.put();
        const card = gridTopTitleCard(host, grid);
        const cell = card && this.cells()[gridCards(grid).indexOf(card)];
        const line = gridTopLine(host) ?? 0;
        this.line = line - this.hostTop();
        this.title = cell
            ? {
                  place: cell.at,
                  above: line - card.getBoundingClientRect().top,
              }
            : null;
    }

    private hostTop(): number {
        return this.host.getBoundingClientRect().top + this.host.clientTop;
    }

    private columns(cards: Parameters<typeof countColumns>[1]): number {
        const grid = this.grid();
        const view = grid?.ownerDocument.defaultView;
        if (!grid || !view) return 0;
        return countColumns(
            view.getComputedStyle(grid).gridTemplateColumns,
            cards
        );
    }
}
