import {
    afterRenderEffect,
    ChangeDetectorRef,
    computed,
    DestroyRef,
    DOCUMENT,
    ElementRef,
    inject,
    Signal,
    signal,
    untracked,
} from '@angular/core';
import { GridRest, HeldGridRows, MeasuredCards } from './grid-held-rows';
import {
    canKeepNearRows,
    drawnGridRows,
    gridItemKey,
    gridOffsetIn,
    gridRowAt,
    GridRowHeights,
    gridRowName,
    GridRowsLayout,
    GridRowsWindow,
    gridRowTops,
    gridSpacers,
    isTouchPage,
    nearGridRows,
    sameGridRows,
    sameGridRowsLayout,
} from './grid-near-rows';
import { gridCards } from './grid-window';
import { createGridWindow, GridWindowView } from './grid-window.controller';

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
    /** Its page goes out of the document, kept (true), or comes back. */
    setAside(aside: boolean): void;
}

/** Every page's rows: Films and Series come back as tall as they were. */
const heights = new GridRowHeights();

const itemOf = <T>(cell: T | GridCell<T>): T =>
    cell instanceof GridCell ? cell.item : cell;

/** What the page shows now: the signals may already be a render ahead. */
interface DrawnRows<T> {
    readonly items: readonly T[];
    readonly cells: readonly GridCell<T>[];
    readonly window: GridRowsWindow;
}

/** Draws at most to settle a new layout; two do, three with a new tallest row. */
const MAX_DRAWS = 4;
/** The first cards of the list, no spacer around them. */
const firstCards = (end: number): GridRowsWindow => ({
    parts: [{ start: 0, end }],
    spacers: [0, 0],
    middleRow: 0,
});

/**
 * The grid's rows: the TV shell's window (`grid-window.controller.ts`), the
 * rows near the screen, PC or phone, when the page asks for them (`asked`,
 * `grid-near-rows.ts`), every card otherwise. Built in the grid's injection
 * context; the grid's host is the scroller.
 */
export function createGridRows<T extends object>(
    items: Signal<readonly T[]>,
    suspended: Signal<boolean>,
    asked: Signal<boolean>
): GridRowsView<T> {
    const tv = createGridWindow(items, suspended);
    if (tv.enabled) {
        const none = computed(() => null);
        const nothing = () => undefined;
        return {
            ...tv,
            trackKey: (index, cell) => tv.trackKey(index, itemOf(cell)),
            near: computed(() => false),
            topSpacer: none,
            bottomSpacer: none,
            middleSpacer: none,
            itemOf,
            prepare: nothing,
            showKey: nothing,
            settle: nothing,
            setAside: nothing,
        };
    }

    const host: HTMLElement = inject(ElementRef).nativeElement;
    const cdr = inject(ChangeDetectorRef);
    const destroyRef = inject(DestroyRef);
    const page = inject(DOCUMENT);
    const allowed = canKeepNearRows(page);
    const touch = isTouchPage(page);
    const near = computed(() => allowed && asked());

    const layout = signal<GridRowsLayout | null>(null, {
        equal: sameGridRowsLayout,
    });
    const scrollTop = signal(0);
    /** Counts the heights learnt: the tops are read again. */
    const learnt = signal(0);
    /** No box to measure (a hidden page): every card, as without this. */
    const whole = signal(false);
    /** The place of the card that has the focus. */
    const focused = signal<number | null>(null);
    /** The rows that stay on the page; a phone keeps the near ones only. */
    const held = touch ? null : new HeldGridRows();
    /** Counts the rows that joined it at rest: the range is read again. */
    const joined = signal(0);
    const measured = new MeasuredCards();

    const tops = computed(() => {
        const drawn = layout();
        learnt();
        return drawn ? gridRowTops(items(), drawn, heights) : [0];
    });
    const range = computed<GridRowsWindow>(
        () => {
            const count = items().length;
            const drawn = layout();
            if (whole()) return firstCards(count);
            // One card says the columns: the rows it is drawn for are not
            // known yet, and a list given back is drawn at its place only.
            if (!drawn) {
                held?.clear();
                return firstCards(Math.min(1, count));
            }
            const { look, columns, gap, gridOffset, viewportHeight } = drawn;
            const place = focused();
            joined();
            const nearest = nearGridRows(
                tops(),
                scrollTop() - gridOffset,
                viewportHeight,
                touch
            );
            const rows = drawnGridRows(
                held?.hold(nearest, items(), look) ?? nearest,
                place === null ? null : Math.floor(place / columns),
                tops().length - 1
            );
            const spacers = gridSpacers(tops(), gap, rows);
            const [{ start, end }] = rows;
            return {
                parts: rows.map((part) => ({
                    start: part.start * columns,
                    end: Math.min(count, part.end * columns),
                })),
                spacers,
                middleRow:
                    rows.length > 1
                        ? (spacers[0] > 0 ? 2 : 1) + end - start
                        : 0,
            };
        },
        { equal: sameGridRows }
    );
    let cells: readonly GridCell<T>[] = [];
    const rendered = computed<readonly (T | GridCell<T>)[]>(() => {
        const list = items();
        if (!near()) return list;
        const known = new Map(cells.map((cell) => [cell.at, cell]));
        const next: GridCell<T>[] = [];
        for (const { start, end } of range().parts) {
            for (let at = start; at < end; at++) {
                const cell = known.get(at);
                const same = cell && cell.item === list[at];
                next.push(same ? cell : new GridCell(at, list[at]));
            }
        }
        cells = next;
        return next;
    });

    let drawn: DrawnRows<T> = { items: [], cells: [], window: firstCards(0) };
    const noteDrawn = () => {
        drawn = { items: items(), cells, window: range() };
    };
    /** The page brought up to the signals, before the next frame. */
    const draw = () => {
        cdr.detectChanges();
        noteDrawn();
    };
    const gridElement = () =>
        host.querySelector<HTMLElement>(':scope > .grid-list__grid');

    /** Reads the rows drawn, and keeps their heights; null without any. */
    const read = (): GridRowsLayout | null => {
        const grid = gridElement();
        const { parts, spacers } = drawn.window;
        if (!grid || suspended() || parts[0].end === 0) return null;
        const seen = measured.read(host, grid, drawn.cells, layout()?.look);
        if (!seen) {
            // Hidden before its first measure; hidden later, it stays as is.
            if (!layout()) whole.set(true);
            return null;
        }
        const { look, columns } = seen.layout;
        const count = drawn.items.length;
        let news = false;
        if (parts.length > 1 && layout()?.columns !== columns) {
            // Drawn for other columns, two parts share a row: which height
            // is a spacer's cannot be told. A card says how tall a row can be.
            const tall = gridCards(grid).map((card) => card.offsetHeight);
            news = heights.guess(look, Math.max(...tall));
        } else {
            const rows = parts.reduce(
                (sum, { start, end }) =>
                    sum + Math.ceil((end - start) / columns),
                spacers.filter((px) => px > 0).length
            );
            if (seen.tracks.length !== rows) {
                // Rows this cannot read: every card, as without it.
                whole.set(true);
                return null;
            }
            let row = 0;
            for (const [part, { start, end }] of parts.entries()) {
                if (spacers[part] > 0) row++;
                for (let at = start; at < end; at += columns) {
                    const height = seen.tracks[row++];
                    // Other columns: the cards there are no whole rows.
                    const isRow =
                        start % columns === 0 &&
                        Math.min(count, at + columns) <= end;
                    const told = isRow
                        ? heights.learn(
                              look,
                              gridRowName(drawn.items, at, columns),
                              height
                          )
                        : heights.guess(look, height);
                    news ||= told;
                }
            }
        }
        if (news) learnt.update((count) => count + 1);
        whole.set(false);
        return seen.layout;
    };

    /**
     * The first title of a row, drawn with its top `above` px over the line.
     * Drawn again while its rows teach a height: the page has to stand on
     * the very spacers the offset is counted with.
     */
    const bring = (place: number, above: number): void => {
        const target = () => {
            const now = layout();
            if (!now) return null;
            const all = tops();
            const row = Math.floor(place / now.columns);
            const tall = all[row + 1] - all[row] - now.gap;
            const hidden = Math.min(above, Math.max(0, tall - 1));
            return now.gridOffset + all[row] + hidden - now.line;
        };
        for (let pass = 0; pass < MAX_DRAWS; pass++) {
            const top = target();
            if (top === null) return;
            scrollTop.set(top);
            if (pass > 0 && sameGridRows(drawn.window, range())) break;
            draw();
            layout.set(read() ?? layout());
        }
        const top = target();
        if (top === null) return;
        host.scrollTop = top;
        scrollTop.set(host.scrollTop);
    };

    /** The rows of that offset drawn, the spacers right for it. */
    const drawAt = (top: number): void => {
        scrollTop.set(top);
        draw();
        // Their real heights read: other spacers, other rows may be due.
        layout.set(read() ?? layout());
        if (!sameGridRows(drawn.window, range())) draw();
    };

    /**
     * Reads the grid as drawn. In another layout than before (a cover size,
     * the list view, a wider window), the rows not drawn are elsewhere: the
     * browser's scroll anchoring cannot hold the title at the top alone.
     */
    const measure = (): void =>
        untracked(() => {
            if (destroyRef.destroyed || !near()) return;
            if (held) rest.ask();
            const seen = read();
            if (!seen) return;
            const before = layout();
            if (!before) {
                // Asked for on a list already down the page (the account's
                // strip gone, Films takes its showcase): with one card drawn
                // to know the columns, the page was cut short, and the
                // offset with it.
                const top = scrollTop();
                layout.set(seen);
                if (top > host.scrollTop) {
                    drawAt(top);
                    host.scrollTop = top;
                }
                scrollTop.set(host.scrollTop);
                return;
            }
            if (before.look === seen.look) {
                layout.set(seen);
                scrollTop.set(host.scrollTop);
                return;
            }
            const y = scrollTop() + before.line - before.gridOffset;
            const all = tops();
            const row = gridRowAt(all, y);
            layout.set(seen);
            if (y > 0) bring(row * before.columns, y - all[row]);
            else {
                scrollTop.set(host.scrollTop);
                draw();
            }
        });

    /** Out of the document, its page kept: no row joins the near ones. */
    let aside = false;
    const canRest = () =>
        !aside && near() && !!layout() && !whole() && !suspended();
    const show = () =>
        measured.show(gridCards(canRest() ? gridElement() : null), drawn.cells);
    const rest = new GridRest(host.ownerDocument.defaultView, show, () => {
        if (!canRest()) return;
        measured.keep();
        const shown = range();
        // A row the focus already keeps changes nothing: the next one.
        while (held?.grow(tops().length - 1)) {
            joined.update((count) => count + 1);
            if (!sameGridRows(shown, range())) return;
        }
    });

    /**
     * 5-FICHE-QUITTEE-PAGE-GARDEE-F6: a page kept aside keeps its near rows
     * alone. Every row that had joined them, hundreds of cards, was laid out
     * again in the very image that showed the page back (111 ms, 68 for a
     * page made anew; 255 with a longer list, 25 Dec 2026).
     */
    const lighten = (): void =>
        untracked(() => {
            if (!aside || destroyRef.destroyed || !near() || !layout()) return;
            held?.clear();
            joined.update((count) => count + 1);
            if (!sameGridRows(drawn.window, range())) draw();
        });

    /** Where the list stands: its lead may have grown above it since. */
    const follow = (): void => {
        const now = layout();
        const grid = gridElement();
        if (!now || !grid) return;
        layout.set({ ...now, gridOffset: gridOffsetIn(host, grid) });
        scrollTop.set(host.scrollTop);
    };
    /** The rows as the signals want them, once they are measured. */
    const ready = (): boolean => {
        if (destroyRef.destroyed || !untracked(near)) return false;
        draw();
        measure();
        return untracked(layout) !== null && !untracked(whole);
    };

    const cardPlace = (target: EventTarget | null): number | null => {
        const card = (target as HTMLElement | null)?.closest?.('mat-card');
        const index = gridCards(gridElement()).indexOf(card as HTMLElement);
        return drawn.cells[index]?.at ?? null;
    };
    // By touch, the card come back to from its sheet or its menu has the
    // focus, and no Tab follows: every card gone past since would stay.
    const onFocusIn = (event: Event) => {
        if (near() && !touch) focused.set(cardPlace(event.target));
    };
    // The window losing the front leaves the focus on its card.
    const onFocusOut = (event: Event) => {
        if (host.ownerDocument.activeElement !== event.target) {
            focused.set(null);
        }
    };
    const onScroll = () => {
        rest.moved();
        if (near() && layout()) follow();
        // Every card drawn: kept for the day the near rows are asked for.
        else scrollTop.set(host.scrollTop);
    };
    const resizeObserver =
        !allowed || typeof ResizeObserver === 'undefined'
            ? null
            : new ResizeObserver(() => measure());
    host.addEventListener('scroll', onScroll, { passive: true });
    host.addEventListener('focusin', onFocusIn);
    host.addEventListener('focusout', onFocusOut);
    destroyRef.onDestroy(() => {
        rest.stop();
        resizeObserver?.disconnect();
        host.removeEventListener('scroll', onScroll);
        host.removeEventListener('focusin', onFocusIn);
        host.removeEventListener('focusout', onFocusOut);
    });

    let watched: HTMLElement | null = null;
    afterRenderEffect({
        read: () => {
            if (!near()) {
                // Asked for again, they are measured anew, where the list is.
                layout.set(null);
                return;
            }
            rendered();
            range();
            suspended();
            untracked(noteDrawn);
            const grid = gridElement();
            if (grid && grid !== watched) {
                watched = grid;
                resizeObserver?.observe(host);
                resizeObserver?.observe(grid);
            }
            measure();
        },
    });

    const spacer = (pick: (all: readonly number[]) => number) =>
        computed(() => (near() ? pick(range().spacers) || null : null));
    return {
        ...tv,
        near,
        rendered,
        topSpacer: spacer((all) => all[0]),
        bottomSpacer: spacer((all) => all[all.length - 1]),
        middleSpacer: computed(() => {
            if (!near() || range().parts.length < 2) return null;
            return { px: range().spacers[1], row: range().middleRow };
        }),
        itemOf,
        trackKey: (index, cell) => (cell instanceof GridCell ? cell.at : index),
        synchronize() {
            if (destroyRef.destroyed || !near() || !layout()) return;
            follow();
            if (!sameGridRows(drawn.window, range())) draw();
        },
        prepare(top) {
            if (ready()) drawAt(top);
        },
        showKey(key) {
            if (!ready()) return;
            const place = items().findIndex(
                (item) => gridItemKey(item) === key
            );
            if (place >= 0) bring(place, 0);
        },
        settle() {
            ready();
        },
        setAside(now) {
            aside = now;
            if (!held) return;
            const view = page.defaultView;
            if (!now) rest.ask();
            // Never in the click that opens the sheet.
            else if (typeof view?.requestIdleCallback === 'function')
                view.requestIdleCallback(lighten);
            else view?.setTimeout(lighten);
        },
    };
}
