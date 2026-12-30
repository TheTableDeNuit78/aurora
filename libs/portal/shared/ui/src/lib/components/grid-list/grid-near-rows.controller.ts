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
import { ColumnDrag } from '@iptvnator/ui/components';
import { GridColumnDrag } from './grid-column-drag';
import { oncePainted } from './grid-first-screen';
import { GridRest, HeldGridRows, MeasuredCards } from './grid-held-rows';
import {
    canKeepNearRows,
    drawnGridRows,
    gridItemKey,
    gridOffsetIn,
    GridRowHeights,
    GridRowsLayout,
    GridRowsWindow,
    gridRowTops,
    gridSpacers,
    isTouchPage,
    LastGridLayout,
    nearGridRows,
    sameGridRows,
    sameGridRowsLayout,
    screenGridRows,
} from './grid-near-rows';
import {
    DrawnRows,
    firstCards,
    GridCell,
    GridRowsView,
    itemOf,
} from './grid-rows-view';
import { gridCards } from './grid-window';
import { createGridWindow } from './grid-window.controller';

/** Every page's rows: Films and Series come back as tall as they were. */
const heights = new GridRowHeights();
/** The layout they were last drawn in, for the next page to start from. */
const lastLayout = new LastGridLayout();

/** Draws at most to settle a new layout; two do, three with a new tallest row. */
const MAX_DRAWS = 4;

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
        };
    }

    const host: HTMLElement = inject(ElementRef).nativeElement;
    const cdr = inject(ChangeDetectorRef);
    const destroyRef = inject(DestroyRef);
    const page = inject(DOCUMENT);
    const allowed = canKeepNearRows(page);
    const touch = isTouchPage(page);
    const near = computed(() => allowed && asked());
    const columnDrag = inject(ColumnDrag).active;
    /** The column beside the grid is dragged. */
    const dragged = computed(() => columnDrag() && near() && !suspended());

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
    /**
     * 5-FILMS-GRILLE-L-ECRAN-D-ABORD-F3 (Hugo, 25 Dec 2026: what takes more
     * than 80 ms, as short as it can be). Films drew 32 cards before its first
     * picture, 6 to 18 of them on screen. True until that picture is painted:
     * the rows on screen alone, the near ones join them right after. Once per
     * grid, as Direct does (`grid-first-screen.ts`).
     */
    const screenAlone = signal(true);
    let cancelPainted: (() => void) | null = null;
    /** The layout is the last page's: this one's is not read yet. */
    let guessed = false;
    /** The grid's width as last read. */
    let readWidth = 0;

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
            const y = scrollTop() - gridOffset;
            const nearest = screenAlone()
                ? screenGridRows(tops(), y, viewportHeight)
                : nearGridRows(tops(), y, viewportHeight, touch);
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
    const drag = new GridColumnDrag(host, gridElement, () => drawn.cells);

    /** Reads the rows drawn, and keeps their heights; null without any. */
    const read = (): GridRowsLayout | null => {
        const grid = gridElement();
        const { parts } = drawn.window;
        if (!grid || suspended() || parts[0].end === 0) return null;
        // Dragged, the cards skipped remember a width they went through.
        const known = drag.on ? undefined : layout()?.look;
        const seen = measured.read(host, grid, drawn.cells, known);
        if (!seen) {
            // Hidden before its first measure; hidden later, it stays as is.
            if (guessed) layout.set(null);
            guessed = false;
            if (!layout()) whole.set(true);
            return null;
        }
        guessed = false;
        readWidth = grid.getBoundingClientRect().width;
        lastLayout.keep(host, seen.layout);
        const { look, columns } = seen.layout;
        let news: boolean | null;
        if (parts.length > 1 && layout()?.columns !== columns) {
            // Drawn for other columns, two parts share a row: which height
            // is a spacer's cannot be told. A card says how tall a row can be.
            const tall = gridCards(grid).map((card) => card.offsetHeight);
            news = heights.guess(look, Math.max(...tall));
        } else news = heights.learnRows(seen.layout, seen.tracks, drawn);
        if (news === null) {
            // Rows this cannot read: every card, as without it.
            whole.set(true);
            return null;
        }
        if (news) learnt.update((count) => count + 1);
        whole.set(false);
        return seen.layout;
    };

    /**
     * The first title of a row, drawn with its top `above` px over the line.
     * Drawn again while its rows teach a height: the page has to stand on
     * the very spacers the offset is counted with. `line`: another one than
     * the line now, the one the title was noted from.
     */
    const bring = (place: number, above: number, line?: number): void => {
        const target = () => {
            const now = layout();
            if (!now) return null;
            const all = tops();
            const row = Math.floor(place / now.columns);
            const tall = all[row + 1] - all[row] - now.gap;
            const hidden = Math.min(above, Math.max(0, tall - 1));
            return now.gridOffset + all[row] + hidden - (line ?? now.line);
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

    /** The last page's layout, for one card drawn on a page made anew. */
    const guess = (): GridRowsLayout | null => {
        const oneCard =
            drawn.items.length > 1 && drawn.window.parts[0].end === 1;
        if (layout() || whole() || suspended() || !oneCard) return null;
        const last = gridElement() && lastLayout.take(host);
        guessed = !!last;
        return last;
    };

    /**
     * True while the column beside the grid is dragged, the title at the top
     * held: there is nothing else to do. Taken, the rows far from the screen
     * leave first.
     */
    const isDragged = (before: GridRowsLayout | null): boolean => {
        if (!before || guessed || !dragged()) return false;
        if (!drag.on) {
            drag.take(before, tops(), scrollTop());
            held?.clear();
            joined.update((count) => count + 1);
            if (!sameGridRows(drawn.window, range())) draw();
        }
        return drag.holds(before.columns);
    };

    /**
     * Reads the grid as drawn. In another layout than before (a cover size,
     * the list view, a wider window), the rows not drawn are elsewhere: the
     * browser's scroll anchoring cannot hold the title at the top alone.
     */
    const measure = (): void =>
        untracked(() => {
            if (destroyRef.destroyed || !near()) return;
            const before = layout();
            if (isDragged(before)) return;
            if (held) rest.ask();
            const seen = guess() ?? read();
            const wasDragged = drag.on;
            drag.on &&= dragged();
            if (!seen) return;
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
            if (!wasDragged && before.look === seen.look) {
                layout.set(seen);
                scrollTop.set(host.scrollTop);
                return;
            }
            const title = wasDragged
                ? drag.title
                : drag.note(before, tops(), scrollTop());
            layout.set(seen);
            if (title && title.place < items().length) {
                bring(title.place, title.above, drag.line);
            } else {
                scrollTop.set(host.scrollTop);
                draw();
            }
            drag.put();
        });

    const canRest = () =>
        near() && !!layout() && !whole() && !suspended() && !dragged();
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
     * Where the list stands: its lead may have grown above it since. Beside a
     * column that slides, the scroll's event comes on a page already laid out
     * at the next width, before the resize's: where the grid starts there is
     * not where the rows known did, and the title at the top went up by the
     * row the header had lost. `measure` reads it all, in that same frame.
     */
    const follow = (): void => {
        const now = layout();
        const grid = gridElement();
        if (!now || !grid) return;
        if (grid.getBoundingClientRect().width === readWidth) {
            layout.set({ ...now, gridOffset: gridOffsetIn(host, grid) });
        }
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
        drag.scrolled();
        if (near() && layout()) {
            // Moved, not put back at its place: the event of that comes too.
            if (Math.abs(host.scrollTop - scrollTop()) >= 1) {
                screenAlone.set(false);
            }
            follow();
        }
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
        cancelPainted?.();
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
                drag.on = false;
                return;
            }
            rendered();
            range();
            suspended();
            dragged();
            untracked(noteDrawn);
            const grid = gridElement();
            if (grid && grid !== watched) {
                watched = grid;
                resizeObserver?.observe(host);
                resizeObserver?.observe(grid);
            }
            measure();
            const { defaultView } = page;
            if (!defaultView || !untracked(layout) || untracked(whole)) return;
            cancelPainted ??= oncePainted(defaultView, () =>
                screenAlone.set(false)
            );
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
    };
}
