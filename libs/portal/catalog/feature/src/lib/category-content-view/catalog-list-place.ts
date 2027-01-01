import {
    afterNextRender,
    DestroyRef,
    ElementRef,
    inject,
    Injectable,
    Injector,
    untracked,
} from '@angular/core';
import type { GridListComponent } from '@iptvnator/portal/shared/ui';
import { newListScrollTop, scrollForNewList } from './catalog-new-list-scroll';

/** As many lists as the facades keep offsets for. */
const KEPT = 8;

/**
 * 3R-FILMS-CATEGORIE-OUVERTE-AU-MILIEU-F5: a page left right after a pick (on
 * Stalker, « Tout » and a category are two routes, the page built again
 * between them) goes before the render that places the new list: its own
 * offset is saved in the new list's name, and the category opened as far down
 * as « Tout » had gone. The lists a page left so are kept here, for the page
 * that shows them to place them.
 */
@Injectable({ providedIn: 'root' })
export class CatalogUnplacedLists {
    private readonly lists = new Set<string>();

    /** The page goes, `list` picked and never placed; the oldest goes past 8. */
    leave(list: string): void {
        this.lists.delete(list);
        this.lists.add(list);
        if (this.lists.size > KEPT) {
            const [oldest] = this.lists;
            this.lists.delete(oldest);
        }
    }

    /** Whether `list` was left so; told once. */
    take(list: string): boolean {
        return this.lists.delete(list);
    }
}

/** Where the page's list stands in its grid, and what is kept of it. */
export interface CatalogListPlace {
    /** The list on show: another one than the last starts under the filters. */
    show(resetKey: string): void;
    /**
     * The page is back from aside (`KeptTabPages`): its next list is its
     * first, as on a page made anew. True when it was left down the page.
     */
    reopen(): boolean;
    /** The page goes: the grid's offset to save, or null without a grid. */
    leave(): number | null;
    /** Whether the last page left the list on show unplaced; told once. */
    takeUnplaced(): boolean;
    /** Places that list, once the last page's offset is given back. */
    placeNew(): void;
}

/**
 * Built in the page's injection context, apart from the page (its file holds
 * 400 lines). `listKey` names the list on its account.
 */
export function createCatalogListPlace(
    gridList: () => GridListComponent | undefined,
    resetKey: () => string,
    listKey: () => string
): CatalogListPlace {
    const unplaced = inject(CatalogUnplacedLists);
    const injector = inject(Injector);
    const host: HTMLElement = inject(ElementRef).nativeElement;
    const gridElement = () => host.querySelector<HTMLElement>('app-grid-list');
    let shown: string | null = null;
    /** The list the grid's offset is right for. */
    let placed: string | null = null;
    // The grid's last reported offset. On destroy the view is already
    // detached from the document, where `scrollTop` reads 0: this is saved
    // instead. Scroll events do not bubble but can be captured.
    let lastScrollTop = 0;
    const trackScroll = (event: Event) => {
        const target = event.target;
        if (target instanceof HTMLElement && target.matches('app-grid-list')) {
            lastScrollTop = target.scrollTop;
        }
    };
    host.addEventListener('scroll', trackScroll, {
        capture: true,
        passive: true,
    });
    inject(DestroyRef).onDestroy(() =>
        host.removeEventListener('scroll', trackScroll, { capture: true })
    );

    return {
        show(key) {
            if (shown === null) {
                placed = key;
            } else if (shown !== key) {
                // 4-11: under the filters, not on the showcase. The offset is
                // kept at once: a grid already there fires no scroll event.
                scrollForNewList(
                    gridElement(),
                    (top) => {
                        if (top !== null) lastScrollTop = top;
                        placed = key;
                    },
                    (run) => untracked(() => afterNextRender(run, { injector }))
                );
            }
            shown = key;
        },
        reopen() {
            const down = lastScrollTop > 0;
            shown = null;
            lastScrollTop = 0;
            return down;
        },
        leave() {
            const grid = gridElement();
            if (!grid) return null;
            // A category picked just now, its route already coming: the
            // offset saved in its name is still the old list's.
            if (placed !== resetKey()) unplaced.leave(listKey());
            return grid.isConnected ? grid.scrollTop : lastScrollTop;
        },
        takeUnplaced: () => unplaced.take(listKey()),
        placeNew() {
            const grid = gridElement();
            const top = grid ? newListScrollTop(grid) : null;
            if (top !== null) gridList()?.restoreScrollPosition(top);
        },
    };
}
