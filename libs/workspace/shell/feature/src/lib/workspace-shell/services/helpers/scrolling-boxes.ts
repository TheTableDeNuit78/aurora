import { DestroyRef, NgZone } from '@angular/core';

/** What a box wears while it scrolls: the cards' sheets read it. */
const SCROLLING = 'is-scrolling';
/** What a page's own box wears from its first scroll on, for good. */
const SCROLLED = 'has-scrolled';
/** At rest once no `scroll` came for this long: more than a slow image. */
export const SCROLL_REST_MS = 150;

/**
 * Marks the box that scrolls (`is-scrolling`), until it rests. The mouse stays
 * where it is over a list on the move: each card that passes under it lit up,
 * then went out again, over 220 ms, its lifted poster and its wide shadow
 * painted at every image of the way (5-MOLETTE-SANS-MOUVEMENT-DE-SURVOL-F8).
 * Under the mark, no card lights up (`_hover-at-rest.scss`): the one under the
 * mouse does once the list rests.
 *
 * A box that has scrolled keeps a second mark (`has-scrolled`): the red dots of
 * Direct's tiles beat when the page opens, no more once its list has moved
 * (5-MOLETTE-TUILES-DU-DIRECT-F3). Never the shell's own scroller: it stays
 * from one page to the next, and the home page scrolled once left the dots
 * still until the next launch (5-POINTS-ROUGES-ETEINTS-APRES-UN-DEFILEMENT-F3).
 *
 * `scroll` does not bubble: it is read on its way down (capture), passive and
 * outside Angular; the mark goes on the box itself, its cards alone restyled.
 * Nothing without something that hovers (a phone).
 */
export function markScrollingBoxes(options: {
    /** The shell's element: every page's scroller is inside it. */
    host: HTMLElement;
    /** The shell's own scroller, the same box from one page to the next. */
    page: () => HTMLElement | undefined;
    zone: NgZone;
    destroyRef: DestroyRef;
}): void {
    const { host, zone } = options;
    if (typeof globalThis.matchMedia !== 'function') return;
    const mouse = globalThis.matchMedia('(any-hover: hover)');
    /** Each box on the move, and when it last moved. */
    const moving = new Map<Element, number>();
    let timer: ReturnType<typeof setTimeout> | undefined;

    const rest = (): void => {
        timer = undefined;
        const now = performance.now();
        let next = SCROLL_REST_MS;
        for (const [box, moved] of Array.from(moving)) {
            const left = moved + SCROLL_REST_MS - now;
            if (left > 0) {
                next = Math.min(next, left);
            } else {
                moving.delete(box);
                box.classList.remove(SCROLLING);
            }
        }
        if (moving.size) timer = setTimeout(rest, next);
    };
    const onScroll = (event: Event): void => {
        const box = event.target;
        if (!(box instanceof Element) || !mouse.matches) return;
        if (!moving.has(box)) {
            box.classList.add(SCROLLING);
            if (box !== options.page()) box.classList.add(SCROLLED);
        }
        moving.set(box, performance.now());
        timer ??= setTimeout(rest, SCROLL_REST_MS);
    };
    const listen = { capture: true, passive: true } as const;
    zone.runOutsideAngular(() =>
        host.addEventListener('scroll', onScroll, listen)
    );
    options.destroyRef.onDestroy(() => {
        host.removeEventListener('scroll', onScroll, listen);
        clearTimeout(timer);
    });
}
