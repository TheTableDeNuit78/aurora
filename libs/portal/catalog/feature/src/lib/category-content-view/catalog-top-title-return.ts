import { DestroyRef, ElementRef, inject } from '@angular/core';
import type { GridListComponent } from '@iptvnator/portal/shared/ui';
import { readCatalogHeaderLine } from './catalog-header-line';
import {
    type CatalogPhoneList,
    createCatalogPhonePlace,
} from './catalog-phone-place';
import {
    type CatalogTopTitle,
    CatalogTopTitleMemory,
} from './catalog-top-title-memory';

/** What the page does with its title at the top (4-12-RETOUR-REGLAGES-F4). */
export interface CatalogTopTitleReturn {
    /** Notes the grid's title at the top, at its offset: before a detail opens. */
    note(grid: HTMLElement): void;
    /**
     * True from a detail's note until a scroll ends: the offset saved with
     * it still goes with its title, and the page leaving keeps it.
     */
    heldForDetail(): boolean;
    /**
     * Back on the page: gives what puts that title at its place, else the px
     * as before. The title is found once: the scroll that brings it back ends
     * in its turn and notes it at another offset (the rows above get their
     * real height, up to 54px), where the one saved finds it no more.
     */
    back(scrollTop: number): () => void;
}

/**
 * C123 2, its rest: the cover size changed in Settings, the way back to Films
 * or Series brings the same title to the top. Built in the page's injection
 * context, apart from the page (its file holds 400 lines). The title is noted
 * once a scroll ends — never on each scroll event — and before a detail
 * opens; on destroy the view is detached: the last note stands.
 *
 * 3R-RETOUR-FICHE-TITRE-DU-HAUT-DECALE-F2: a card opened at the bottom of
 * the list, the next page came before the page left — the browser's scroll
 * anchoring moved the offset, a scroll with no `scrollend`. A film's sheet
 * is a route of its own that selects its item once its answer comes: the
 * page leaving saved that moved offset over the card's, the title noted
 * with the card's no longer matched it, and the px came back, on a page
 * made anew — the card cut under the header (1 traced run in 12, 21 Dec
 * 2026). Until a scroll ends, the offset saved with the card's note stands.
 *
 * In the phone app, each note is kept with the history entry too, for the
 * page that opens it again (`catalog-phone-place.ts`).
 */
export function createCatalogTopTitleReturn(
    gridList: () => GridListComponent | undefined,
    list: () => string,
    catalog: CatalogPhoneList
): CatalogTopTitleReturn {
    const memory = inject(CatalogTopTitleMemory);
    const host: HTMLElement = inject(ElementRef).nativeElement;
    let heldForDetail = false;
    const note = (grid: HTMLElement) => {
        const anchor = gridList()?.topTitle.anchor() ?? null;
        const { scrollTop } = grid;
        const title = anchor && { ...anchor, scrollTop };
        memory.note(list(), title);
        keepPhonePlace(scrollTop, title);
    };
    const noteOnScrollEnd = (event: Event) => {
        const target = event.target;
        if (target instanceof HTMLElement && target.matches('app-grid-list')) {
            heldForDetail = false;
            note(target);
        }
    };
    host.addEventListener('scrollend', noteOnScrollEnd, {
        capture: true,
        passive: true,
    });
    inject(DestroyRef).onDestroy(() =>
        host.removeEventListener('scrollend', noteOnScrollEnd, {
            capture: true,
        })
    );
    const restore = (title: CatalogTopTitle | null, scrollTop: number) => {
        // Its place is counted from the line under the header.
        readCatalogHeaderLine(host);
        const grid = gridList();
        if (!title || !grid?.topTitle.restore(title)) {
            grid?.restoreScrollPosition(scrollTop);
        }
    };
    const keepPhonePlace = createCatalogPhonePlace(catalog, list, (place) => {
        memory.note(place.list, place.title);
        restore(memory.at(list(), place.top), place.top);
    });
    return {
        note(grid) {
            note(grid);
            heldForDetail = true;
        },
        heldForDetail: () => heldForDetail,
        back(scrollTop) {
            // Stalker's sheet opens in this same page: once it closes and
            // its offset is given back, the page leaving saves its own.
            heldForDetail = false;
            const title = memory.at(list(), scrollTop);
            return () => restore(title, scrollTop);
        },
    };
}
