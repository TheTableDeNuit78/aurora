import { effect, signal, type ElementRef, type Signal } from '@angular/core';

/**
 * True while no pixel of the showcase is in the window: the rows are scrolled
 * over it, or its page is put away. It then holds as it does in a hidden
 * window — its slow zoom and its fill kept the screen drawing at every frame,
 * unseen — and goes on from where it stopped.
 *
 * An observer, never a place read at each scroll: it calls back only when the
 * showcase leaves or comes back. Without one (tests), it is always in sight.
 */
export function injectDashboardHeroOutOfSight(
    box: Signal<ElementRef<HTMLElement> | undefined>
): Signal<boolean> {
    const outOfSight = signal(false);
    effect((onCleanup) => {
        const showcase = box()?.nativeElement;
        if (!showcase || typeof IntersectionObserver === 'undefined') {
            return;
        }
        const observer = new IntersectionObserver((entries) => {
            for (const entry of entries) {
                outOfSight.set(!entry.isIntersecting);
            }
        });
        observer.observe(showcase);
        onCleanup(() => observer.disconnect());
    });
    return outOfSight.asReadonly();
}
