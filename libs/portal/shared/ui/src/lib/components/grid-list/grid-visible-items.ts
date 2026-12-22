import {
    afterEveryRender,
    afterRenderEffect,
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
 * resize or a next page, as the channel list's 300 ms: no programme is asked
 * for the tiles a scroll only passes over.
 */
export const GRID_VISIBLE_SETTLE_MS = 300;
/** One row beyond each edge, so the next row's programme is already asked for. */
export const GRID_VISIBLE_MARGIN_ROWS = 1;
/**
 * 3R-T1, C232 a′ (Hugo, 30 Nov 2026 at 17:50: « quand c'est fait les 50
 * prochains et si je descend la liste elle verifie la liste »), then C248 b
 * (20:04: « 248b »): the items just after those on screen, told with them —
 * Direct's checker asks them next —, one screen of them, at most this many.
 */
export const GRID_AHEAD_ITEMS = 50;

/**
 * C248 b: as many items ahead as one screen shows — counted from the grid's
 * own size of tiles and of window, the rows seen at this scroll —, at most
 * {@link GRID_AHEAD_ITEMS}.
 */
export function gridAheadCount(
    itemCount: number,
    geometry: GridGeometry,
    scrollTop: number
): number {
    const seen = computeGridWindow(itemCount, geometry, scrollTop, 0);
    return Math.min(GRID_AHEAD_ITEMS, seen.end - seen.start);
}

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
    /** The items on screen, and one screen of those after them ({@link gridAheadCount}). */
    report: (visible: readonly T[], ahead: readonly T[]) => void,
    /** Signals that lay the cards out anew (a view, a size), read for change. */
    layout?: () => unknown
): GridVisibleItemsWatch {
    const host: HTMLElement = inject(ElementRef).nativeElement;
    const destroyRef = inject(DestroyRef);
    let timer: ReturnType<typeof setTimeout> | undefined;
    /** The slice last told, and how many items followed it. */
    let last: readonly T[] | null = null;
    let lastAhead = 0;
    let reportedAt = Number.NEGATIVE_INFINITY;
    /** What the last render laid out, to tell a new list from a next page. */
    let seen: { list: readonly T[]; shape: unknown; on: boolean } | null = null;
    /**
     * A new list laid out without a card to measure yet (the skeletons of a
     * load, a hidden grid): read again after each render until it has one,
     * or until the settle timer reads it, as before.
     */
    let freshPending = false;

    const read = (): GridReading => {
        if (destroyRef.destroyed || !untracked(active)) return 'off';
        const grid = host.querySelector<HTMLElement>(
            ':scope > .grid-list__grid'
        );
        const geometry = grid ? measureGridGeometry(host, grid) : null;
        // Loading (skeletons, no card yet), hidden or empty: nothing to say.
        if (!geometry) return 'unmeasured';
        const list = untracked(items);
        const { start, end } = computeGridWindow(
            list.length,
            geometry,
            host.scrollTop,
            GRID_VISIBLE_MARGIN_ROWS
        );
        const slice = list.slice(start, end);
        const ahead = list.slice(
            end,
            end + gridAheadCount(list.length, geometry, host.scrollTop)
        );
        // The same tiles on screen, as many after them: the caller already
        // asked for them. A next page under the screen tells its first ones.
        if (last && sameSlice(last, slice) && lastAhead === ahead.length)
            return 'same';
        last = slice;
        lastAhead = ahead.length;
        reportedAt = performance.now();
        report(slice, ahead);
        return 'reported';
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
    /** A new list, layout or switch: read in this render, the wait kept as a backstop. */
    const readFresh = (): void => {
        if (performance.now() - reportedAt < GRID_VISIBLE_SETTLE_MS) {
            schedule();
            return;
        }
        freshPending = read() === 'unmeasured';
        if (freshPending) schedule();
    };

    host.addEventListener('scroll', schedule, { passive: true });
    const resizeObserver =
        typeof ResizeObserver === 'undefined'
            ? null
            : new ResizeObserver(schedule);
    resizeObserver?.observe(host);
    destroyRef.onDestroy(() => {
        clearTimeout(timer);
        host.removeEventListener('scroll', schedule);
        resizeObserver?.disconnect();
        if (last && untracked(active)) report([], []);
    });

    // A new list (a category, a sort, a search), a new layout (rows for
    // tiles, another size: other cards on screen, the box unchanged, so no
    // resize tells) or the switch turned on is read in this render; a next
    // page, like a scroll, waits for the grid to settle. `active` also reads
    // the tiles' programmes: one arriving lays nothing out anew, so it only
    // waits, as before.
    afterRenderEffect({
        read: () => {
            const list = items();
            const shape = layout?.();
            const on = active();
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
            else schedule();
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
