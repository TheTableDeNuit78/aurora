import { computed, Signal } from '@angular/core';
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

/** The grid's spacers, from the rows drawn; none with every card drawn. */
export function rowSpacers(
    near: Signal<boolean>,
    range: Signal<GridRowsWindow>
): Pick<GridRowsView<unknown>, 'topSpacer' | 'bottomSpacer' | 'middleSpacer'> {
    const spacer = (pick: (all: readonly number[]) => number) =>
        computed(() => (near() ? pick(range().spacers) || null : null));
    return {
        topSpacer: spacer((all) => all[0]),
        bottomSpacer: spacer((all) => all[all.length - 1]),
        middleSpacer: computed(() => {
            if (!near() || range().parts.length < 2) return null;
            return { px: range().spacers[1], row: range().middleRow };
        }),
    };
}

/** What the page shows now: the signals may already be a render ahead. */
export interface DrawnRows<T> {
    readonly items: readonly T[];
    readonly cells: readonly GridCell<T>[];
    readonly window: GridRowsWindow;
}

/**
 * The cells of those parts. A card keeps its own while its title is the same;
 * outside `due`, the places written first (null: all of them), it keeps the
 * title it has.
 */
export function cellsOf<T>(
    items: readonly T[],
    parts: GridRowsWindow['parts'],
    cells: readonly GridCell<T>[],
    due: { readonly start: number; readonly end: number } | null
): readonly GridCell<T>[] {
    const known = new Map(cells.map((cell) => [cell.at, cell]));
    const next: GridCell<T>[] = [];
    for (const { start, end } of parts) {
        for (let at = start; at < end; at++) {
            const cell = known.get(at);
            const later = due && (at < due.start || at >= due.end);
            const kept = cell && (later || cell.item === items[at]);
            next.push(kept ? cell : new GridCell(at, items[at]));
        }
    }
    return next;
}

/** The list as its cards show it: one not written yet keeps its title. */
export function shownItems<T>(
    items: readonly T[],
    cells: readonly GridCell<T>[]
): readonly T[] {
    const late = cells.filter(({ at, item }) => item !== items[at]);
    if (!late.length) return items;
    const shown = items.slice();
    for (const { at, item } of late) shown[at] = item;
    return shown;
}

/** The first cards of the list, no spacer around them. */
export const firstCards = (end: number): GridRowsWindow => ({
    parts: [{ start: 0, end }],
    spacers: [0, 0],
    middleRow: 0,
});
