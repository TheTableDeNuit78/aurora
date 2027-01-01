import { effect, inject, Injectable, Injector, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router } from '@angular/router';
import type {
    PortalCatalogFacade,
    PortalCatalogRefinements,
} from '@iptvnator/portal/shared/util';
import {
    keepPhoneAppPlace,
    phoneApp,
    phoneAppPlaceIn,
} from '@iptvnator/shared/interfaces';

/** Whether this page has opened a list yet: from then on, it remembers. */
@Injectable({ providedIn: 'root' })
export class CatalogPhoneMemory {
    alive = false;
}

/**
 * In the phone app, « Non vus », the order and the platform of a list come
 * back with it once Android has closed the app (APK-MOBILE.md, 4.46). On the
 * PC, closing the window only hides it: its page keeps them. Here they are
 * kept with the history entry, as the list's place is
 * (`catalog-phone-place.ts`), and put back in the first list a new page opens;
 * what that page holds goes for the lists after it, as on the PC.
 *
 * Built in the page's injection context. `listOpened` comes after the facade
 * has set the list up: it puts back an order of its own.
 */
export function createCatalogPhoneRefinements(
    catalog: Pick<
        PortalCatalogFacade<unknown, unknown, unknown>,
        'playlist' | 'refinements' | 'restoreRefinements'
    >,
    /** The page is kept out of the document: the entry is another page's. */
    aside: () => boolean = () => false
): { listOpened(): void } {
    const { refinements } = catalog;
    if (!phoneApp() || !refinements) return { listOpened: () => undefined };

    const memory = inject(CatalogPhoneMemory);
    const injector = inject(Injector);
    let opened = false;
    const kept = () =>
        phoneAppPlaceIn<PortalCatalogRefinements>(
            window.history.state,
            'refinements'
        );
    const keep = () => {
        const now = untracked(refinements);
        if (JSON.stringify(now) !== JSON.stringify(kept())) {
            keepPhoneAppPlace('refinements', now);
        }
    };
    // Another category or a word typed is another entry, or the same one
    // written anew by the router: without them.
    inject(Router)
        .events.pipe(takeUntilDestroyed())
        .subscribe((event) => {
            if (opened && !aside() && event instanceof NavigationEnd) keep();
        });

    return {
        listOpened() {
            // Opened again once its account is known, which starts it over.
            if (opened || !untracked(catalog.playlist)) return;
            opened = true;
            const before = memory.alive ? null : kept();
            memory.alive = true;
            if (before) catalog.restoreRefinements?.(before);
            effect(
                () => {
                    refinements();
                    keep();
                },
                { injector }
            );
        },
    };
}
