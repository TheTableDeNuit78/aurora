import { DestroyRef, ElementRef, inject } from '@angular/core';
import type { GridListComponent } from '@iptvnator/portal/shared/ui';
import { CatalogTopTitleMemory } from './catalog-top-title-memory';

/** What the page does with its title at the top (4-12-RETOUR-REGLAGES-F4). */
export interface CatalogTopTitleReturn {
    /** Notes the grid's title at the top, at its offset: before a detail opens. */
    note(grid: HTMLElement): void;
    /**
     * True from a detail's note until a scroll ends: the offset saved with
     * it still goes with its title, and the page leaving keeps it.
     */
    heldForDetail(): boolean;
    /** Back on the page: that title at its place, else the px as before. */
    restore(scrollTop: number): void;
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
 */
export function createCatalogTopTitleReturn(
    gridList: () => GridListComponent | undefined,
    list: () => string
): CatalogTopTitleReturn {
    const memory = inject(CatalogTopTitleMemory);
    const host: HTMLElement = inject(ElementRef).nativeElement;
    let heldForDetail = false;
    const note = (grid: HTMLElement) => {
        const anchor = gridList()?.topTitle.anchor() ?? null;
        memory.note(list(), anchor && { ...anchor, scrollTop: grid.scrollTop });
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
    return {
        note(grid) {
            note(grid);
            heldForDetail = true;
        },
        heldForDetail: () => heldForDetail,
        restore(scrollTop) {
            // Stalker's sheet opens in this same page: once it closes and
            // its offset is given back, the page leaving saves its own.
            heldForDetail = false;
            const grid = gridList();
            const title = memory.at(list(), scrollTop);
            if (!title || !grid?.topTitle.restore(title)) {
                grid?.restoreScrollPosition(scrollTop);
            }
        },
    };
}
