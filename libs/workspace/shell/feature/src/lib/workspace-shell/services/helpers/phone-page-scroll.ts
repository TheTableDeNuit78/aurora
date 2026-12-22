import { DestroyRef, NgZone, Signal, WritableSignal } from '@angular/core';

/**
 * The bar on a phone held upright (Hugo, 8 Dec 2026 at 01:33 : « en arriere
 * plan d'aurora la recherche favoris et reglages c'est un fond noir et quand
 * je descend ce fond noir se barre et c'est un truc transparent ca serait pas
 * mieux un fond transparent des le depart pour le truc en haut ? » ; 01:38,
 * « 1a »): clear while the page sits at its top, the app's ground running on
 * behind it; its dark, blurred veil once the page scrolls.
 *
 * Each page scrolls in its own box — the shell's for the home page, the
 * grid's for Films and Direct, the families' for Favourites —: any vertical
 * scroller inside the page counts, never a row slid sideways. `scroll` does
 * not bubble: it is read on its way down (capture), passive, outside
 * Angular, and only a change of state comes back in.
 */
export function watchPhonePageScroll(options: {
    /** The shell's element: every page's scroller is inside it. */
    host: HTMLElement;
    /** The page's box (`#workspaceContent`); the bar's own rows are not. */
    page: () => HTMLElement | null | undefined;
    phone: Signal<boolean>;
    scrolled: WritableSignal<boolean>;
    zone: NgZone;
    destroyRef: DestroyRef;
}): void {
    const { host, page, phone, scrolled, zone } = options;
    const onScroll = (event: Event): void => {
        const target = event.target;
        if (
            !phone() ||
            !(target instanceof Element) ||
            !page()?.contains(target) ||
            target.scrollHeight <= target.clientHeight + 1
        ) {
            return;
        }
        const now = target.scrollTop > 0;
        if (now !== scrolled()) {
            zone.run(() => scrolled.set(now));
        }
    };
    const listen = { capture: true, passive: true } as const;
    zone.runOutsideAngular(() =>
        host.addEventListener('scroll', onScroll, listen)
    );
    options.destroyRef.onDestroy(() =>
        host.removeEventListener('scroll', onScroll, listen)
    );
}
