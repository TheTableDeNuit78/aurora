import { DestroyRef, effect, inject, untracked } from '@angular/core';
import type { PortalCatalogFacade } from '@iptvnator/portal/shared/util';
import {
    keepPhoneAppPlace,
    phoneApp,
    phoneAppPlaceIn,
} from '@iptvnator/shared/interfaces';
import type { CatalogTopTitle } from './catalog-top-title-memory';

/** Where a list of Films or Series was, kept with its history entry. */
export interface CatalogPhonePlace {
    /** The page that wrote it (`performance.timeOrigin`). */
    readonly page: number;
    readonly list: string;
    /** The cards it had grown to. */
    readonly count: number;
    readonly top: number;
    readonly title: CatalogTopTitle | null;
}

/** What ends the wait: the user is already somewhere else in the list. */
const USER_GESTURES = [
    'wheel',
    'touchstart',
    'keydown',
    'pointerdown',
] as const;

/** What it reads of the page's facade, and how the list grows. */
export type CatalogPhoneList = Pick<
    PortalCatalogFacade<unknown, unknown, unknown>,
    | 'provider'
    | 'selectedItem'
    | 'paginatedContent'
    | 'isPaginatedContentLoading'
    | 'hasMore'
    | 'loadMore'
    | 'platforms'
>;

/**
 * In the phone app, a list opened again in a new page (Android closed the app,
 * or its page died: APK-MOBILE.md, 3.14) comes back where it was. The page's
 * own memory (the facade's offset, `CatalogTopTitleMemory`) went with it, so
 * the place is kept with the history entry; the page that wrote it still has
 * the other, and goes by that one.
 *
 * Xtream only: its list is all in memory, and grows to the same cards at once
 * — a platform's, as TMDB gives its titles.
 * Built in the page's injection context; returns what keeps a new place.
 */
export function createCatalogPhonePlace(
    catalog: CatalogPhoneList,
    list: () => string,
    restore: (place: CatalogPhonePlace) => void
): (top: number, title: CatalogTopTitle | null) => void {
    if (!phoneApp() || catalog.provider !== 'xtream') return () => undefined;

    const page = performance.timeOrigin;
    const place = phoneAppPlaceIn<CatalogPhonePlace>(
        window.history.state,
        'list'
    );
    let waiting = place !== null && place.page !== page;
    if (place && waiting) {
        const ready = () =>
            !catalog.selectedItem() &&
            !catalog.isPaginatedContentLoading() &&
            !!catalog.paginatedContent()?.length &&
            list() === place.list;
        const short = () =>
            (catalog.paginatedContent()?.length ?? 0) < place.count &&
            catalog.platforms?.chosen() != null &&
            catalog.platforms.more() &&
            !catalog.platforms.appendFailed();
        const stop = () => {
            waiting = false;
            wait.destroy();
            for (const type of USER_GESTURES) {
                window.removeEventListener(type, stop, true);
            }
        };
        // Once the list is the right one, a frame later: the page sets its
        // category as it opens, which brings the list back to its first cards.
        const wait = effect(() => {
            // Read here too: the last titles may come and change nothing.
            short();
            if (!ready()) return;
            requestAnimationFrame(() => {
                if (!waiting || !untracked(ready)) return;
                untracked(() => grow(catalog, place.count));
                if (untracked(short)) return;
                stop();
                requestAnimationFrame(() => restore(place));
            });
        });
        for (const type of USER_GESTURES) {
            window.addEventListener(type, stop, {
                capture: true,
                passive: true,
            });
        }
        inject(DestroyRef).onDestroy(stop);
    }

    return (top, title) => {
        // The list's own first scrolls are not where the user was.
        if (waiting) return;
        const count = untracked(catalog.paginatedContent)?.length ?? 0;
        const now: CatalogPhonePlace = {
            page,
            list: list(),
            count,
            top,
            title,
        };
        keepPhoneAppPlace('list', now);
    };
}

/** As many cards as before, unless the list holds fewer now. */
function grow(catalog: CatalogPhoneList, count: number): void {
    const length = () => catalog.paginatedContent()?.length ?? 0;
    let before = -1;
    while (length() < count && length() > before && catalog.hasMore()) {
        before = length();
        catalog.loadMore();
    }
}
