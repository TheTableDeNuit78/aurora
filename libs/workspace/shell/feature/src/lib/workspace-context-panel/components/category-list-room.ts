import { DestroyRef, NgZone } from '@angular/core';

/**
 * Films' and Series' column starts below the showcase, as tall as the window
 * under the bar: until the page has risen, the foot of its list is under the
 * window (`workspace-shell.component.scss`). Turned to its end with the mouse
 * on it, the list kept its last categories down there, and Tab went to them
 * unseen. The old Aurora's column stood in its page, which took over the
 * wheel at the list's end.
 *
 * Here the list gets, after its last line, as much room as it has under the
 * window: its end stops at the window's foot, the showcase still there. A
 * list that stands whole in the window gets none (Direct, the phone's
 * drawer).
 *
 * Measured when the mouse comes on the list, at each notch there and when
 * the keyboard reaches a line, never as the page scrolls: the cards' own
 * scroll costs nothing more. Once a scroll ends, and only while there is
 * room: the page has risen, and what it leaves empty under the last line is
 * taken back, the lines sliding down to the window's foot. Set as the list's
 * own padding, not as a variable, which would restyle each of its lines.
 *
 * Returns the measure, for a reveal to take first: a line near the list's end
 * only comes above the window's foot with this room under it.
 */
export function keepListEndInWindow(options: {
    /** The list, which scrolls. */
    list: HTMLElement;
    zone: NgZone;
    destroyRef: DestroyRef;
    /** Turned, pressed or typed in: where the list stands is the user's. */
    touched: () => void;
}): () => void {
    const { list, zone, touched } = options;
    let room = 0;

    /** How far `bottom` is under the window's foot, in whole pixels. */
    const under = (bottom: number): number =>
        Math.max(0, Math.round(bottom - window.innerHeight));

    /** How much of the list is under the window: its whole height at most. */
    const hidden = (): number =>
        Math.min(under(list.getBoundingClientRect().bottom), list.clientHeight);

    /** How much of its room the list has scrolled into. */
    const used = (): number =>
        list.scrollTop > 0
            ? Math.ceil(
                  list.scrollTop +
                      list.clientHeight -
                      (list.scrollHeight - room)
              )
            : 0;

    const measure = (): void => {
        // What the list has scrolled into its room stays, or the browser
        // would bring its lines back down: it goes as the list goes up.
        const next = Math.max(hidden(), Math.min(room, used()));
        if (next === room) return;
        if (!room) document.addEventListener('scrollend', settle, true);
        if (!next) document.removeEventListener('scrollend', settle, true);
        room = next;
        list.style.paddingBottom = room ? `${room}px` : '';
    };

    /** At the end of any scroll; the slide's own then takes the room back. */
    const settle = (): void => {
        const empty = used() - hidden();
        if (empty > 0) {
            list.scrollTo({ top: list.scrollTop - empty, behavior: 'smooth' });
        } else {
            measure();
        }
    };

    const onFocus = (event: FocusEvent): void => {
        const line = event.target as HTMLElement;
        // A click focuses too: its line is seen already, and must not move
        // between the button's press and its release.
        if (!line.matches(':focus-visible')) return;
        touched();
        measure();
        const below = under(line.getBoundingClientRect().bottom);
        if (below) list.scrollTop += below;
    };

    const passive = { passive: true } as const;
    const touches = ['wheel', 'pointerdown', 'keydown'] as const;
    zone.runOutsideAngular(() => {
        for (const touch of touches) {
            list.addEventListener(touch, touched, passive);
        }
        list.addEventListener('pointerenter', measure, passive);
        list.addEventListener('wheel', measure, passive);
        list.addEventListener('focusin', onFocus);
    });
    options.destroyRef.onDestroy(() => {
        for (const touch of touches) list.removeEventListener(touch, touched);
        list.removeEventListener('pointerenter', measure);
        list.removeEventListener('wheel', measure);
        list.removeEventListener('focusin', onFocus);
        document.removeEventListener('scrollend', settle, true);
    });
    return measure;
}
