import { DestroyRef, inject, Signal, signal } from '@angular/core';

/**
 * Where the column becomes the phone's drawer: its stylesheet's
 * `@media (max-width: 640px)`, the width the drawer service closes it past.
 */
export const CONTEXT_DRAWER_MEDIA = '(max-width: 640px)';

/**
 * How late the answer below follows the breakpoint. The query's `change`
 * event comes in the frame whose style first meets the new width, before
 * its animation-frame callbacks: one frame late, the answer would turn in
 * those callbacks, before that style; two, it turns once that style is
 * computed.
 */
export const DRAWER_LAYOUT_LAG_FRAMES = 2;

/**
 * Whether the column is laid out as the phone's drawer, followed
 * {@link DRAWER_LAYOUT_LAG_FRAMES} frames late
 * (3R-COLONNE-CACHEE-REVIENT-EN-ELARGISSANT-F5, the 5, 16 Dec 2026).
 *
 * A CSS transition starts on any change of its property's computed value,
 * with the transition of the style it arrives at — a crossing of the
 * breakpoint too. Widening, the column's width transition, there for a fold
 * (180 ms), played the drawer's whole width back to the PC's: folded, the
 * column showed again, then slid away, the grid moving about 200 px with
 * it. Narrowing, the drawer's own slide (200 ms) carried the column out
 * over the page. Late, this answer still names the side of the frames
 * before at the first style computed after a crossing, either way: the
 * stylesheet holds the transitions off where the two disagree. It is set
 * long before the crossing, so it never races that style (a class set at
 * the `change` event could land after a style a script forced meanwhile).
 * Two frames on it follows, and the fold, the handle's double-click and the
 * drawer slide again.
 *
 * Called in an injection context: the listener and a pending frame go with
 * its owner. Without `matchMedia` (jest without a fake), false: the PC.
 */
export function drawerLayoutFollowedLate(): Signal<boolean> {
    const destroyRef = inject(DestroyRef);
    const query =
        typeof globalThis.matchMedia === 'function'
            ? globalThis.matchMedia(CONTEXT_DRAWER_MEDIA)
            : null;
    const drawer = signal(query?.matches === true);
    if (!query) {
        return drawer.asReadonly();
    }
    let frame: number | null = null;
    const cancel = () => {
        if (frame !== null) {
            cancelAnimationFrame(frame);
            frame = null;
        }
    };
    const follow = (framesLeft: number) => {
        if (framesLeft === 0) {
            frame = null;
            drawer.set(query.matches);
            return;
        }
        frame = requestAnimationFrame(() => follow(framesLeft - 1));
    };
    // A crossing back before the answer followed starts the count again:
    // the answer goes straight to where the query ends.
    const onChange = () => {
        cancel();
        follow(DRAWER_LAYOUT_LAG_FRAMES);
    };
    query.addEventListener('change', onChange);
    destroyRef.onDestroy(() => {
        query.removeEventListener('change', onChange);
        cancel();
    });
    return drawer.asReadonly();
}
