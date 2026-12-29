import { DOCUMENT } from '@angular/common';
import {
    afterNextRender,
    DestroyRef,
    ElementRef,
    inject,
    Injectable,
    Injector,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationStart, Router } from '@angular/router';
import {
    gridTopLine,
    type GridTopTitleAnchor,
    gridTopTitleAnchor,
    layOutRowsAbove,
    restoreGridTopTitle,
} from '@iptvnator/portal/shared/ui';

export type NewTitlesKind = 'all' | 'movies' | 'series';

/** Where the page was left. */
export interface NewTitlesPlace {
    /** When the update whose titles it showed was made. */
    readonly at: number;
    readonly kind: NewTitlesKind;
    readonly scrollTop: number;
    /** The title at the top; null while the first poster is under the line. */
    readonly title: GridTopTitleAnchor | null;
    /** How many cards come before it: they are built with the window's. */
    readonly before: number;
}

export interface NewTitlesReturn {
    /** The place to give back; null: a new visit, at the top, on « Tout ». */
    readonly place: NewTitlesPlace | null;
    /** Called with the titles: the very render that draws them is placed. */
    giveBack(): void;
}

@Injectable({ providedIn: 'root' })
class NewTitlesPlaceMemory {
    left: NewTitlesPlace | null = null;
}

/** Those of the chosen chip: it only hides the other kind's. */
function gridsOf(page: HTMLElement): HTMLElement[] {
    return Array.from(
        page.querySelectorAll<HTMLElement>('.grid-list__grid')
    ).filter((grid) => !grid.closest('[hidden]'));
}

function cardsOf(grid: HTMLElement): HTMLElement[] {
    return Array.from(grid.querySelectorAll<HTMLElement>(':scope > mat-card'));
}

/** The first card the top line crosses, films then series, or the next one. */
function titleAtTheTop(
    page: HTMLElement
): Pick<NewTitlesPlace, 'title' | 'before'> {
    const none = { title: null, before: 0 };
    const line = gridTopLine(page);
    const cards = ([] as HTMLElement[]).concat(...gridsOf(page).map(cardsOf));
    const box = (card: HTMLElement) => card.getBoundingClientRect();
    if (line === null || cards.length === 0 || box(cards[0]).top >= line)
        return none;
    const before = cards.findIndex((card) => box(card).bottom > line);
    const grid = cards[before]?.parentElement;
    if (!grid) return none;
    return { title: gridTopTitleAnchor(page, grid, cards[before]), before };
}

function putBack(page: HTMLElement, place: NewTitlesPlace): void {
    const { title } = place;
    const grids = gridsOf(page);
    const found = title
        ? grids.findIndex((grid) =>
              cardsOf(grid).some(
                  (card) => card.dataset['catalogFocusKey'] === title.key
              )
          )
        : -1;
    // A series: the last films, above it, count for a guessed height too.
    const films = found > 0 ? cardsOf(grids[found - 1]) : [];
    if (films.length > 0)
        layOutRowsAbove(page, grids[found - 1], films[films.length - 1]);
    if (!title || found < 0 || !restoreGridTopTitle(page, grids[found], title))
        page.scrollTop = place.scrollTop;
}

/**
 * 5-NOUVEAUTES-RETOUR-EN-HAUT-F7 (Hugo, 18 Nov 2026 at 02:13, of the home
 * page: « quand je clique sur une fiche de film et que je fais retour je
 * retourne pas au j'y etais mais pas loin »): back from a sheet, the page
 * opened again at its top, on « Tout ». A Back gives it its place: the same
 * chip, and the same title at the top — found by its key, so a size of cover
 * changed meanwhile keeps it too —, before the first image shows it.
 *
 * The page scrolls by itself and goes with its route: the shell's memory
 * (`WorkspaceScrollMemoryService`) knows nothing of it. The place is noted
 * when a navigation starts, the page still there. One place, of one update:
 * new titles arrived since open at the top. The TV's grid keeps a window of
 * rows of its own: nothing changes there.
 *
 * Built in the page's injection context. `ready` is false while the titles
 * load: a second Back pressed then leaves the place as it was.
 */
export function createNewTitlesReturn(
    at: number | null,
    kind: () => NewTitlesKind,
    ready: () => boolean
): NewTitlesReturn {
    const memory = inject(NewTitlesPlaceMemory);
    const router = inject(Router);
    const injector = inject(Injector);
    const destroyRef = inject(DestroyRef);
    const page: HTMLElement = inject(ElementRef).nativeElement;
    const root = inject(DOCUMENT).documentElement;
    if (at === null || root.classList.contains('tv-shell'))
        return { place: null, giveBack: () => undefined };

    router.events.pipe(takeUntilDestroyed()).subscribe((event) => {
        if (!(event instanceof NavigationStart) || !ready()) return;
        memory.left = {
            at,
            kind: kind(),
            scrollTop: page.scrollTop,
            ...titleAtTheTop(page),
        };
    });
    const back = router.currentNavigation()?.trigger === 'popstate';
    const place = back && memory.left?.at === at ? memory.left : null;
    return {
        place,
        giveBack() {
            // The page may be gone before its titles: a second Back.
            if (place && !destroyRef.destroyed)
                afterNextRender(() => putBack(page, place), { injector });
        },
    };
}
