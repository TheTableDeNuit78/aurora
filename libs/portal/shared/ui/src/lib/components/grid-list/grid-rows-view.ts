import { Signal } from '@angular/core';
import { GridRowsWindow } from './grid-near-rows';
import { GridWindowView } from './grid-window.controller';

/** What `grid-near-rows.controller.ts` gives the grid, and draws with. */

/**
 * A card drawn, and its place in the whole list. The place is its `@for`
 * key, as `$index` is with every card drawn: a new sort or category writes
 * its titles into the cards already there. It has to travel with the item:
 * Angular asks the key of the cards already there again, with the new list.
 */
export class GridCell<T> {
    constructor(
        readonly at: number,
        readonly item: T
    ) {}
}

export interface GridRowsView<T> extends Omit<
    GridWindowView<T>,
    'rendered' | 'trackKey'
> {
    /** True while the rows near the screen are the only ones drawn. */
    readonly near: Signal<boolean>;
    /** The items to render, each in its {@link GridCell} when `near`. */
    readonly rendered: Signal<readonly (T | GridCell<T>)[]>;
    /** The spacers before and after the cards; null without one. */
    readonly topSpacer: Signal<number | null>;
    readonly bottomSpacer: Signal<number | null>;
    /** The one between the focused card's rows and the screen's, on its row. */
    readonly middleSpacer: Signal<{
        readonly px: number;
        readonly row: number;
    } | null>;
    trackKey(index: number, cell: T | GridCell<T>): unknown;
    itemOf(cell: T | GridCell<T>): T;
    /** Draws the rows of that offset, for the host to scroll there next. */
    prepare(scrollTop: number): void;
    /** Draws the row of that title, on the line the cards scroll under. */
    showKey(key: string): void;
    /** The cards drawn in another layout: the title at the top found again. */
    settle(): void;
}

export const itemOf = <T>(cell: T | GridCell<T>): T =>
    cell instanceof GridCell ? cell.item : cell;

/** What the page shows now: the signals may already be a render ahead. */
export interface DrawnRows<T> {
    readonly items: readonly T[];
    readonly cells: readonly GridCell<T>[];
    readonly window: GridRowsWindow;
}

/** The first cards of the list, no spacer around them. */
export const firstCards = (end: number): GridRowsWindow => ({
    parts: [{ start: 0, end }],
    spacers: [0, 0],
    middleRow: 0,
});
