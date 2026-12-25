import { ViewportRuler } from '@angular/cdk/scrolling';
import {
    afterNextRender,
    ChangeDetectorRef,
    DOCUMENT,
    inject,
    Injector,
    type Signal,
    signal,
} from '@angular/core';
import type { MatMenuTrigger } from '@angular/material/menu';

/** Where a menu was asked for: a right click, a long press, or the menu key. */
export type MenuPoint = Pick<MouseEvent, 'clientX' | 'clientY'>;

/**
 * C86 A (Hugo, 19 Nov 2026 at 17:50): the old menu's margins, kept on the
 * menu's real size. It stopped 20px from the right edge (`ContextMenu.tsx:59`,
 * `innerWidth − 220` for its 200px). At the bottom it kept room for a guessed
 * `n × 36 + 12` (`:60`) around rows of 35.5px in a 10px frame: 2 + n / 2 px
 * left over, 3.5px under a series' three rows, 5px under a film's six — 4px,
 * as Hugo chose, is within 1px of both.
 */
const RIGHT_MARGIN_PX = 20;
const BOTTOM_MARGIN_PX = 4;

/**
 * Where a window smaller than the menu leaves it: the old menu's floor at
 * the left and top (`ContextMenu.tsx:59-60`, `Math.max(8, …)`).
 */
const EDGE_PX = 8;

export interface MenuAtPointer {
    /** The place of the zero-size anchor the menu's trigger is on. */
    readonly position: Signal<{ readonly x: string; readonly y: string }>;
    /** Opens the menu at `point`, replacing one that is still open. */
    open(point: MenuPoint): void;
}

/**
 * Call what it gives right after a menu was opened at a point: near an edge
 * of the window, the menu goes back to that point. `place` moves the menu's
 * anchor, in the window. Call it where the component's fields are made.
 */
export function injectKeepMenuAtPointer(
    trigger: () => MatMenuTrigger | undefined,
    place: (x: number, y: number) => void
): (point: MenuPoint) => void {
    const changeDetector = inject(ChangeDetectorRef);
    const injector = inject(Injector);
    const document = inject(DOCUMENT);
    const viewport = inject(ViewportRuler);

    /**
     * C83 B (Hugo, 19 Nov 2026 at 17:12): near an edge, the old menu stayed
     * at the pointer and only slid up, or left, just enough to fit the window
     * (`ContextMenu.tsx:57-66`, on a guessed size); Material turns it over,
     * above or before the pointer. Read where Material put it (its real
     * size), move the anchor so the same side lands where the old menu
     * would be, and let Material place it again on that side. Where neither
     * side is at the pointer (a window smaller than the menu, which Material
     * pushes in), its place stays.
     */
    const keepAtPointer = ({ clientX, clientY }: MenuPoint): void => {
        const opened = trigger();
        const pane = document
            .getElementById(opened?.menu?.panelId ?? '')
            ?.closest('.cdk-overlay-pane');
        if (!opened?.menuOpen || !pane) return;
        const box = pane.getBoundingClientRect();
        const near = (a: number, b: number) => Math.abs(a - b) < 1;
        const after = near(box.left, clientX);
        const below = near(box.top, clientY);
        if (!(after || near(box.right, clientX))) return;
        if (!(below || near(box.bottom, clientY))) return;
        const { width, height } = viewport.getViewportSize();
        const left = Math.min(
            clientX,
            Math.max(EDGE_PX, width - RIGHT_MARGIN_PX - box.width)
        );
        const top = Math.min(
            clientY,
            Math.max(EDGE_PX, height - BOTTOM_MARGIN_PX - box.height)
        );
        // Material holds the side it chose: the menu's left or right edge on
        // the anchor, and its top or bottom.
        const x = after ? left : left + box.width;
        const y = below ? top : top + box.height;
        if (near(x, clientX) && near(y, clientY)) return;
        place(x, y);
        changeDetector.detectChanges();
        opened.updatePosition();
    };

    // Material places it once the page has rendered, before the paint: right
    // after that, put it back at the pointer (C83 B).
    return (point) => afterNextRender(() => keepAtPointer(point), { injector });
}

/**
 * A right click's menu, opened at the pointer and kept there near an edge of
 * the window: a film's card, a channel's tile and row. Call it where the
 * component's fields are made.
 */
export function injectMenuAtPointer(
    trigger: () => MatMenuTrigger
): MenuAtPointer {
    const changeDetector = inject(ChangeDetectorRef);
    const position = signal({ x: '0px', y: '0px' });
    const place = (x: number, y: number) =>
        position.set({ x: `${x}px`, y: `${y}px` });
    const keepAtPointer = injectKeepMenuAtPointer(trigger, place);

    return {
        position: position.asReadonly(),
        open(point) {
            place(point.clientX, point.clientY);
            // Without a zone the view renders a frame later: render the rows
            // and move the anchor now, so the menu opens on them, at the
            // pointer (it opened on the card before, « Hide » alone).
            changeDetector.detectChanges();
            if (trigger().menuOpen) trigger().closeMenu();
            queueMicrotask(() => {
                trigger().openMenu();
                keepAtPointer(point);
            });
        },
    };
}
