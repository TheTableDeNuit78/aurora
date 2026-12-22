import { DestroyRef, ElementRef, inject } from '@angular/core';
import type { GridListComponent } from '@iptvnator/portal/shared/ui';
import { CatalogTopTitleMemory } from './catalog-top-title-memory';

/** What the page does with its title at the top (4-12-RETOUR-REGLAGES-F4). */
export interface CatalogTopTitleReturn {
    /** Notes the grid's title at the top, at its offset: before a detail opens. */
    note(grid: HTMLElement): void;
    /** Back on the page: that title in another layout, else the px as before. */
    restore(scrollTop: number): void;
}

/**
 * C123 2, its rest: the cover size changed in Settings, the way back to Films
 * or Series brings the same title to the top. Built in the page's injection
 * context, apart from the page (its file holds 400 lines). The title is noted
 * once a scroll ends — never on each scroll event — and before a detail
 * opens; on destroy the view is detached: the last note stands.
 */
export function createCatalogTopTitleReturn(
    gridList: () => GridListComponent | undefined,
    list: () => string
): CatalogTopTitleReturn {
    const memory = inject(CatalogTopTitleMemory);
    const host: HTMLElement = inject(ElementRef).nativeElement;
    const note = (grid: HTMLElement) => {
        const anchor = gridList()?.topTitle.anchor() ?? null;
        memory.note(list(), anchor && { ...anchor, scrollTop: grid.scrollTop });
    };
    const noteOnScrollEnd = (event: Event) => {
        const target = event.target;
        if (target instanceof HTMLElement && target.matches('app-grid-list')) {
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
        note,
        restore(scrollTop) {
            const grid = gridList();
            const title = memory.at(list(), scrollTop);
            if (!title || !grid?.topTitle.restore(title)) {
                grid?.restoreScrollPosition(scrollTop);
            }
        },
    };
}
