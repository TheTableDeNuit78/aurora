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
import {
    canKeepNearRows,
    gridItemKey,
    gridOffsetIn,
    gridRowAt,
    GridRowHeights,
    gridRowName,
    GridRowsLayout,
    gridRowTops,
    gridSpacers,
    isTouchPage,
    nearGridRows,
    readGridRows,
    sameGridRowsLayout,
} from './grid-near-rows';
import { GridWindow, sameGridWindow } from './grid-window';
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
    /**
     * True on a page hidden before its first measure (an account being read):
     * every card is drawn, and none is on the screen.
     */
    readonly unseen: Signal<boolean>;
    /** The items to render, each in its {@link GridCell} when `near`. */
    readonly rendered: Signal<readonly (T | GridCell<T>)[]>;
    /** The spacers before and after the cards; null without one. */
    readonly topSpacer: Signal<number | null>;
    readonly bottomSpacer: Signal<number | null>;
    trackKey(index: number, cell: T | GridCell<T>): unknown;
    itemOf(cell: T | GridCell<T>): T;
    /** Draws the rows of that offset, for the host to scroll there next. */
    prepare(scrollTop: number): void;
    /** Draws the row of that title, on the line the cards scroll under. */
    showKey(key: string): void;
    /** The cards drawn in another layout: the title at the top found again. */
    settle(): void;
}

/** Every page's rows: Films and Series come back as tall as they were. */
const heights = new GridRowHeights();

const itemOf = <T>(cell: T | GridCell<T>): T =>
    cell instanceof GridCell ? cell.item : cell;

/** What the page shows now: the signals may already be a render ahead. */
interface DrawnRows<T> {
    readonly items: readonly T[];
    readonly window: GridWindow;
}

/** Draws at most to settle a new layout; two do, three with a new tallest row. */
const MAX_DRAWS = 4;
const NOTHING: GridWindow = { start: 0, end: 0, topPx: 0, bottomPx: 0 };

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
        const never = computed(() => false);
        const nothing = () => undefined;
        return {
            ...tv,
            trackKey: (index, cell) => tv.trackKey(index, itemOf(cell)),
            near: never,
            unseen: never,
            topSpacer: none,
            bottomSpacer: none,
            itemOf,
            prepare: nothing,
            showKey: nothing,
            settle: nothing,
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
    const unseen = signal(false);
    /** The place of the card that has the focus. */
    const focused = signal<number | null>(null);

    const tops = computed(() => {
        const drawn = layout();
        learnt();
        return drawn ? gridRowTops(items(), drawn, heights) : [0];
    });
    const range = computed<GridWindow>(
        () => {
            const count = items().length;
            const drawn = layout();
            if (whole()) return { ...NOTHING, end: count };
            // One card says the columns: the rows it is drawn for are not
            // known yet, and a list given back is drawn at its place only.
            if (!drawn) return { ...NOTHING, end: Math.min(1, count) };
            const { columns, gap, gridOffset, viewportHeight } = drawn;
            const place = focused();
            const rows = nearGridRows(
                tops(),
                scrollTop() - gridOffset,
                viewportHeight,
                place === null ? null : Math.floor(place / columns),
                touch
            );
            return {
                start: rows.start * columns,
                end: Math.min(count, rows.end * columns),
                ...gridSpacers(tops(), gap, rows),
            };
        },
        { equal: sameGridWindow }
    );
    let cells: readonly GridCell<T>[] = [];
    const rendered = computed<readonly (T | GridCell<T>)[]>(() => {
        const list = items();
        if (!near()) return list;
        const { start, end } = range();
        const from = cells[0]?.at ?? 0;
        cells = list.slice(start, end).map((item, index) => {
            const known = cells[start + index - from];
            return known?.item === item
                ? known
                : new GridCell(start + index, item);
        });
        return cells;
    });

    let drawn: DrawnRows<T> = { items: [], window: NOTHING };
    const noteDrawn = () => {
        drawn = { items: items(), window: range() };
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
        const { start, end, topPx, bottomPx } = drawn.window;
        if (!grid || suspended() || end <= start) return null;
        const seen = readGridRows(host, grid);
        if (!seen) {
            // Hidden before its first measure; hidden later, it stays as is.
            if (!layout()) {
                whole.set(true);
                unseen.set(true);
            }
            return null;
        }
        unseen.set(false);
        const { look, columns } = seen.layout;
        const lead = topPx > 0 ? 1 : 0;
        const rows = Math.ceil((end - start) / columns);
        if (seen.tracks.length !== lead + rows + (bottomPx > 0 ? 1 : 0)) {
            // Rows this cannot read: every card, as without it.
            whole.set(true);
            return null;
        }
        const count = drawn.items.length;
        let news = false;
        for (let row = 0; row < rows; row++) {
            const at = start + row * columns;
            const height = seen.tracks[lead + row];
            // Another number of columns: the cards there are no whole rows.
            const isRow =
                start % columns === 0 && Math.min(count, at + columns) <= end;
            const told = isRow
                ? heights.learn(
                      look,
                      gridRowName(drawn.items, at, columns),
                      height
                  )
                : heights.guess(look, height);
            news ||= told;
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
            if (pass > 0 && sameGridWindow(drawn.window, range())) break;
            draw();
            layout.set(read() ?? layout());
        }
        const top = target();
        if (top === null) return;
        host.scrollTop = top;
        scrollTop.set(host.scrollTop);
    };

    /**
     * Reads the grid as drawn. In another layout than before (a cover size,
     * the list view, a wider window), the rows not drawn are elsewhere: the
     * browser's scroll anchoring cannot hold the title at the top alone.
     */
    const measure = (): void =>
        untracked(() => {
            if (destroyRef.destroyed || !near()) return;
            const seen = read();
            if (!seen) return;
            const before = layout();
            if (!before || before.look === seen.look) {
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
        const all = gridElement()?.querySelectorAll(':scope > mat-card') ?? [];
        const index = Array.from(all).findIndex((each) => each === card);
        return index < 0 ? null : drawn.window.start + index;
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
        if (near()) follow();
    };
    const resizeObserver =
        !allowed || typeof ResizeObserver === 'undefined'
            ? null
            : new ResizeObserver(() => measure());
    host.addEventListener('scroll', onScroll, { passive: true });
    host.addEventListener('focusin', onFocusIn);
    host.addEventListener('focusout', onFocusOut);
    destroyRef.onDestroy(() => {
        resizeObserver?.disconnect();
        host.removeEventListener('scroll', onScroll);
        host.removeEventListener('focusin', onFocusIn);
        host.removeEventListener('focusout', onFocusOut);
    });

    let watched: HTMLElement | null = null;
    afterRenderEffect({
        read: () => {
            if (!near()) return;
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

    const spacer = (pick: 'topPx' | 'bottomPx') =>
        computed(() => (near() ? range()[pick] || null : null));
    return {
        ...tv,
        near,
        unseen,
        rendered,
        topSpacer: spacer('topPx'),
        bottomSpacer: spacer('bottomPx'),
        itemOf,
        trackKey: (index, cell) => (cell instanceof GridCell ? cell.at : index),
        synchronize() {
            if (destroyRef.destroyed || !near() || !layout()) return;
            follow();
            if (!sameGridWindow(drawn.window, range())) draw();
        },
        prepare(top) {
            if (!ready()) return;
            scrollTop.set(top);
            draw();
            // Their real heights read: the spacers are right for that offset.
            layout.set(read() ?? layout());
            if (!sameGridWindow(drawn.window, range())) draw();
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
    };
}
