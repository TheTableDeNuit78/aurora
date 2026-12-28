import {
    afterEveryRender,
    afterRenderEffect,
    computed,
    DestroyRef,
    ElementRef,
    inject,
    Signal,
    untracked,
} from '@angular/core';
import {
    computeGridWindow,
    type GridGeometry,
    measureGridGeometry,
} from './grid-window';

/**
 * Quiet time before the tiles on screen are read again after a scroll, a
 * resize or a next page, as the channel list's 300 ms: no provider is asked
 * for the tiles a scroll only passes over.
 */
export const GRID_VISIBLE_SETTLE_MS = 300;
/** One row beyond each edge, so the next row's programme is already asked for. */
export const GRID_VISIBLE_MARGIN_ROWS = 1;
/**
 * The least time between two renders of a scroll: each programme shown has
 * every tile of the grid checked again, and a PC keeps them all.
 */
export const TILE_PASSING_GAP_MS = 100;

/**
 * Tells which items of the grid are on screen (C88 A: the programme on air on
 * Direct's tiles, asked for the tiles on screen only, as the channel list
 * does for its rows). The grid is not windowed on a PC — every loaded card is
 * rendered — so the rows are read from its geometry and scroll offset, the
 * same reading as the TV windowing (`grid-window.ts`).
 *
 * `report` runs only while `active`, and only when the slice on screen holds
 * other items than the last one told:
 * - in the render that lays out a new list (a category, a sort, a search), a
 *   new layout (rows for tiles, another size) or the switch turned on — no
 *   scroll is under way there, so nothing is worth waiting for (H26 5-11:
 *   Direct's tiles waited 300 ms after each category click before asking for
 *   their programme, and those already in the cache showed that late too);
 * - once the grid has been still for {@link GRID_VISIBLE_SETTLE_MS} after a
 *   scroll, a resize or a next page added at the end, and after a new list
 *   that follows the last report by less than that (a burst is told twice
 *   at most, never once per change);
 * - and with an empty slice when the grid goes away, so the caller never
 *   keeps asking for tiles no longer there.
 *
 * `passing` waits for nothing: it is told of each slice a scroll, a resize or
 * a next page brings on screen, for what costs no request
 * (5-DIRECT-TUILES-PROGRAMME-300-MS-F6: a programme this PC knew waited for
 * the rest like the others).
 *
 * Call it in an injection context, before the grid's output that `report`
 * emits on: destroy callbacks run in the order they were registered, and an
 * output ignores an emit once its own has run.
 */
export interface GridVisibleItemsWatch {
    /** Reads the slice on screen now, without waiting for the grid to settle. */
    readNow(): void;
}

/** What one reading of the grid found. */
type GridReading = 'off' | 'unmeasured' | 'same' | 'reported';

/** Diagnostic only, never for master. */
function note(what: string): void {
    const holder = globalThis as unknown as {
        __tuiles?: [number, string][];
    };
    holder.__tuiles = [...(holder.__tuiles ?? []), [performance.now(), what]];
}

/** The same values, an array compared item by item (`layout` builds a new one). */
function sameShape(previous: unknown, next: unknown): boolean {
    if (Array.isArray(previous) && Array.isArray(next)) {
        return (
            previous.length === next.length &&
            previous.every((value, index) => Object.is(value, next[index]))
        );
    }
    return Object.is(previous, next);
}

/** `next` is `previous` with items added at its end (the next page). */
function extendsList<T>(previous: readonly T[], next: readonly T[]): boolean {
    if (previous.length === 0 || next.length < previous.length) return false;
    for (let index = 0; index < previous.length; index++) {
        if (next[index] !== previous[index]) return false;
    }
    return true;
}

/** The same items, in the same order. */
function sameSlice<T>(previous: readonly T[], next: readonly T[]): boolean {
    return (
        previous.length === next.length &&
        previous.every((item, index) => item === next[index])
    );
}

export function watchGridVisibleItems<T extends object>(
    items: Signal<readonly T[]>,
    active: () => boolean,
    /** The items on screen. */
    report: (visible: readonly T[]) => void,
    /** Signals that lay the cards out anew (a view, a size), read for change. */
    layout?: () => unknown,
    /** The items on screen, told as a scroll brings them. */
    passing?: (visible: readonly T[]) => void
): GridVisibleItemsWatch {
    const host: HTMLElement = inject(ElementRef).nativeElement;
    const destroyRef = inject(DestroyRef);
    // `active` also reads the tiles' programmes: one arriving lays nothing
    // out anew, so it neither reads the grid nor puts the wait back.
    const isOn = computed(active);
    let timer: ReturnType<typeof setTimeout> | undefined;
    /** The slice last told. */
    let last: readonly T[] | null = null;
    /** The slice `passing` last heard of, from it or from `report`. */
    let passed: readonly T[] | null = null;
    /** Kept while nothing is laid out anew: measuring asks every card. */
    let geometry: GridGeometry | null = null;
    let reportedAt = Number.NEGATIVE_INFINITY;
    /** What the last render laid out, to tell a new list from a next page. */
    let seen: { list: readonly T[]; shape: unknown; on: boolean } | null = null;
    /**
     * A new list laid out without a card to measure yet (the skeletons of a
     * load, a hidden grid): read again after each render until it has one,
     * or until the settle timer reads it, as before.
     */
    let freshPending = false;

    const measure = (): GridGeometry | null => {
        const grid = host.querySelector<HTMLElement>(
            ':scope > .grid-list__grid'
        );
        return grid ? measureGridGeometry(host, grid) : null;
    };
    const sliceOf = (rows: GridGeometry): readonly T[] => {
        const list = untracked(items);
        const { start, end } = computeGridWindow(
            list.length,
            rows,
            host.scrollTop,
            GRID_VISIBLE_MARGIN_ROWS
        );
        return list.slice(start, end);
    };
    const read = (): GridReading => {
        if (destroyRef.destroyed || !untracked(isOn)) return 'off';
        geometry = measure();
        // Loading (skeletons, no card yet), hidden or empty: nothing to say.
        if (!geometry) {
            note('grille : rien à mesurer');
            return 'unmeasured';
        }
        const slice = sliceOf(geometry);
        // The same tiles on screen: the caller already asked for them.
        if (last && sameSlice(last, slice)) {
            note('grille : les mêmes');
            return 'same';
        }
        last = passed = slice;
        reportedAt = performance.now();
        note(`grille : dit ${slice.length}`);
        report(slice);
        note('grille : dit, fini');
        return 'reported';
    };
    /** The tiles now on screen, without waiting for the grid to settle. */
    const pass = (): void => {
        if (!passing || destroyRef.destroyed || !untracked(isOn)) return;
        geometry ??= measure();
        if (!geometry) return;
        const slice = sliceOf(geometry);
        if (passed && sameSlice(passed, slice)) return;
        passed = slice;
        note(`grille : passe ${slice.length}`);
        passing(slice);
    };
    const settled = (): void => {
        timer = undefined;
        freshPending = false;
        read();
    };
    const schedule = (): void => {
        clearTimeout(timer);
        timer = setTimeout(settled, GRID_VISIBLE_SETTLE_MS);
    };
    const moved = (): void => {
        pass();
        schedule();
    };
    /** A new list, layout or switch: read in this render, the wait kept as a backstop. */
    const readFresh = (): void => {
        geometry = null;
        note(
            `grille : neuve, ${Math.round(performance.now() - reportedAt)} ms après la dernière dite`
        );
        if (performance.now() - reportedAt < GRID_VISIBLE_SETTLE_MS) {
            moved();
            return;
        }
        freshPending = read() === 'unmeasured';
        if (freshPending) schedule();
    };

    host.addEventListener('scroll', moved, { passive: true });
    const resizeObserver =
        typeof ResizeObserver === 'undefined'
            ? null
            : new ResizeObserver(() => {
                  geometry = null;
                  moved();
              });
    resizeObserver?.observe(host);
    destroyRef.onDestroy(() => {
        clearTimeout(timer);
        host.removeEventListener('scroll', moved);
        resizeObserver?.disconnect();
        if (last && untracked(isOn)) report([]);
    });

    // A new list (a category, a sort, a search), a new layout (rows for
    // tiles, another size: other cards on screen, the box unchanged, so no
    // resize tells) or the switch turned on is read in this render; a next
    // page, like a scroll, waits for the grid to settle.
    afterRenderEffect({
        read: () => {
            const list = items();
            const shape = layout?.();
            const on = isOn();
            const before = seen;
            seen = { list, shape, on };
            if (!on) {
                freshPending = false;
                return;
            }
            const fresh =
                !before ||
                !before.on ||
                !sameShape(before.shape, shape) ||
                (list !== before.list && !extendsList(before.list, list));
            if (fresh) readFresh();
            else moved();
        },
    });
    // The cards of a new list may come a render later than it (its
    // skeletons): read them in the render they appear in.
    afterEveryRender({
        read: () => {
            if (freshPending && read() !== 'unmeasured') freshPending = false;
        },
    });

    return {
        readNow: () => {
            clearTimeout(timer);
            timer = undefined;
            freshPending = false;
            read();
        },
    };
}
