import { afterNextRender, inject, Injector, untracked } from '@angular/core';

/** What giving a list back to its page is made of. */
export interface CatalogListBackSteps {
    /** Puts the list where it was left; a second time, nothing moves. */
    place(): void;
    /** Then, once: the card left has its focus back. */
    settle(): void;
}

/**
 * 5-FICHE-QUITTEE-LISTE-REVIENT-F3 (Hugo, 22 Dec 2026: every answer of the
 * app as short as it can be): back from a sheet, a tab or Settings, the list
 * is at its place in the very render that draws it, before the browser
 * paints it. It was given its offset two frames later: the top of the page
 * was painted first, whole, then jumped.
 *
 * Two frames later it is put there again, as before: only then is known what
 * the browser lays out by itself (a column that opens beside the list, the
 * showcase's code loaded meanwhile). Nothing moves when it was right.
 *
 * Built in the page's injection context; the page gone, nothing runs.
 */
export function createCatalogListBack(): (steps: CatalogListBackSteps) => void {
    const injector = inject(Injector);
    return ({ place, settle }) =>
        untracked(() =>
            afterNextRender(
                () => {
                    place();
                    requestAnimationFrame(() =>
                        requestAnimationFrame(() => {
                            place();
                            settle();
                        })
                    );
                },
                { injector }
            )
        );
}
