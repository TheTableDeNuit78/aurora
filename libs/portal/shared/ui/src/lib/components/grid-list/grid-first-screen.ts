import {
    afterRenderEffect,
    computed,
    DestroyRef,
    DOCUMENT,
    inject,
    linkedSignal,
    signal,
    type Signal,
    untracked,
} from '@angular/core';
import type { CoverSize } from '@iptvnator/shared/interfaces';
import { isGridWindowingEnabled } from './grid-window';

/** A live tile's least width, per cover size (`grid-list-tiles.scss`). */
export const TILE_MIN_WIDTH_PX: Readonly<Record<CoverSize, number>> = {
    xsmall: 208,
    small: 256,
    medium: 320,
    large: 390,
};
/** Between two tiles, and between two rows of them (`grid-list-tiles.scss`). */
export const TILE_GAP_PX = 16;
export const TILE_HEIGHT_PX = 78;
/** A channel on a phone held upright (`grid-list-channels-phone.scss`). */
export const PHONE_TILE_HEIGHT_PX = 71;
export const PHONE_MAX_WIDTH_PX = 699;
/** The list view's rows (`grid-list-rows.scss`). */
export const LIST_ROW_HEIGHT_PX = 56;
export const LIST_ROW_GAP_PX = 8;
/** The rest is drawn by then, however busy the page is. */
export const FILL_AT_MOST_MS = 100;

/**
 * As many tiles as the whole window holds. The grid is smaller than it — the
 * head above, the categories beside —, so those drawn always go past its
 * bottom: what comes after them moves nothing on screen, its scrollbar
 * included. Read from the window alone: no layout is asked for.
 */
export function firstScreenItems(
    view: { readonly innerWidth: number; readonly innerHeight: number },
    size: CoverSize,
    listRows: boolean
): number {
    const { innerWidth, innerHeight } = view;
    if (listRows) {
        return Math.ceil(innerHeight / (LIST_ROW_HEIGHT_PX + LIST_ROW_GAP_PX));
    }
    const columns = Math.floor(
        (innerWidth + TILE_GAP_PX) / (TILE_MIN_WIDTH_PX[size] + TILE_GAP_PX)
    );
    const pitch =
        innerWidth <= PHONE_MAX_WIDTH_PX
            ? PHONE_TILE_HEIGHT_PX
            : TILE_HEIGHT_PX + TILE_GAP_PX;
    return Math.max(1, columns) * Math.ceil(innerHeight / pitch);
}

export interface GridFirstScreen<T> {
    /** The first screen's items, then all of them. */
    readonly rendered: Signal<readonly T[]>;
    /** True while some are still to be drawn: the grid's end is not its own. */
    readonly filling: Signal<boolean>;
}

/**
 * 5-DIRECT-F5: Direct built its fifty first tiles before its first picture,
 * fifteen of them on screen. The first list a grid shows is drawn in two: what
 * the window can hold, then the rest once that picture is painted. Once per
 * grid: a later list, a next page or a new view is drawn whole, as before.
 * Never with the TV's windowing, which draws its own rows only.
 */
export function createGridFirstScreen<T>(
    items: Signal<readonly T[]>,
    options: {
        /** Read again until the first list is there. */
        readonly active: () => boolean;
        readonly size: () => CoverSize | undefined;
        readonly listRows: () => boolean;
    }
): GridFirstScreen<T> {
    const document = inject(DOCUMENT);
    const view = document.defaultView;
    if (!view || isGridWindowingEnabled(document)) {
        return { rendered: items, filling: signal(false).asReadonly() };
    }

    const whole = signal(false);
    const shown = computed(() =>
        whole() || !options.active()
            ? Number.POSITIVE_INFINITY
            : firstScreenItems(
                  view,
                  options.size() ?? 'medium',
                  options.listRows()
              )
    );
    const filling = computed(() => items().length > shown());

    let cancel: (() => void) | null = null;
    inject(DestroyRef).onDestroy(() => cancel?.());
    afterRenderEffect({
        read: () => {
            const drawn = options.active() && items().length > 0;
            if (!drawn || whole() || cancel) return;
            cancel = oncePainted(view, () => whole.set(true));
        },
    });

    return {
        rendered: computed(() =>
            filling() ? items().slice(0, shown()) : items()
        ),
        filling,
    };
}

export interface ScreenAlone {
    /** True until the picture of these rows is painted. */
    readonly on: Signal<boolean>;
    /** The rows on screen are drawn: the others come once they are painted. */
    drawn(): void;
    /** The list moved: the others now. */
    end(): void;
}

/**
 * The rows on screen first, for Films and Series: a grid's first list, and
 * one that has `outgrown` the one before it. A search cleared, a status back
 * on « Tous » built 32 cards at once
 * (5-FILMS-LISTE-REVIENT-L-ECRAN-D-ABORD-F5).
 */
export function createScreenAlone<T>(
    items: Signal<readonly T[]>,
    outgrown: (had: number, has: number) => boolean
): ScreenAlone {
    const view = inject(DOCUMENT).defaultView;
    const on = linkedSignal<readonly T[], boolean>({
        source: items,
        computation: (list, before) =>
            !before ||
            before.value ||
            untracked(() => outgrown(before.source.length, list.length)),
    });
    let cancel: (() => void) | null = null;
    inject(DestroyRef).onDestroy(() => cancel?.());
    return {
        on: on.asReadonly(),
        drawn() {
            if (!view || cancel || !untracked(on)) return;
            cancel = oncePainted(view, () => {
                cancel = null;
                on.set(false);
            });
        },
        end: () => on.set(false),
    };
}

/**
 * Runs `task` once the next picture is painted and the page has a quiet
 * moment, {@link FILL_AT_MOST_MS} later at most; gives what calls it off.
 */
export function oncePainted(view: Window, task: () => void): () => void {
    let cancelIdle: (() => void) | null = null;
    // The callback comes before this picture's paint; the quiet time it asks
    // for, after it.
    const frame = view.requestAnimationFrame(() => {
        cancelIdle = whenIdle(task);
    });
    return () => {
        view.cancelAnimationFrame(frame);
        cancelIdle?.();
    };
}

/** iOS has no `requestIdleCallback`: there, the next task. */
function whenIdle(task: () => void): () => void {
    if (typeof requestIdleCallback === 'function') {
        const id = requestIdleCallback(task, { timeout: FILL_AT_MOST_MS });
        return () => cancelIdleCallback(id);
    }
    const id = setTimeout(task, 0);
    return () => clearTimeout(id);
}
