import { afterNextRender, DestroyRef, inject } from '@angular/core';
import { observeEpgPageReturn } from '@iptvnator/ui/epg';

export interface DetourScroll {
    /**
     * Where the list will stand once its page is back; null while the page is
     * on screen, and the list scrolls as usual.
     */
    asideTop(): number | null;
    /** Aside, nothing scrolls: the list will come back there instead. */
    comeBackAt(top: number): void;
}

/**
 * DEFAUT-LISTE-CHAINES-PERDUE-AU-RETOUR (24 Dec 2026): a channel plays, its
 * page is left, then comes back — the very page the mini-player kept aside,
 * out of the document (`mini-player-route-reuse.ts`). The browser has its
 * lists at their top, and tells no scroll. Each is put back where it was,
 * after the layout and before the paint; `back` then draws the rows there.
 *
 * Must run in an injection context.
 */
export function keepScrollThroughDetour(
    pane: HTMLElement,
    back: () => void = () => undefined
): DetourScroll {
    /** Out of the document, or back in it and not laid out yet. */
    let aside = false;
    let top = 0;
    const asideTop = () => (aside || !pane.isConnected ? top : null);
    const keepTop = (): void => {
        if (asideTop() === null) top = pane.scrollTop;
    };
    pane.addEventListener('scroll', keepTop, { passive: true });
    let stopWatching = (): void => undefined;
    afterNextRender(() => {
        aside = !pane.isConnected;
        stopWatching = observeEpgPageReturn(pane, {
            left: () => (aside = true),
            returned: () => {
                aside = false;
                pane.scrollTop = top;
                back();
            },
        });
    });
    inject(DestroyRef).onDestroy(() => {
        stopWatching();
        pane.removeEventListener('scroll', keepTop);
    });
    return {
        asideTop,
        comeBackAt: (next) => (top = Math.max(0, next)),
    };
}
