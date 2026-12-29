import { effect, ElementRef, inject, untracked } from '@angular/core';
import type { GridListComponent } from '@iptvnator/portal/shared/ui';
import { CatalogShowcaseLayoutService } from '@iptvnator/portal/shared/util';
import { readCatalogHeaderLine } from './catalog-header-line';
import { createCatalogListBack } from './catalog-list-back';

/**
 * C676 A (Hugo, 24 Dec 2026): the provider back after a cut, the account's
 * strip leaves and Films or Series takes its showcase and its title back, in
 * the box that scrolls: the offset kept, the cards went down by what the two
 * pages' tops differ. The browser's scroll anchoring lets go there, the box's
 * own padding changing with it. The title at the top is held instead; as much
 * when the strip comes (the provider cut). The page at its top stays there:
 * its showcase takes the place of the one under the strip.
 *
 * Read in an effect of the page, which runs before its template is drawn; put
 * back as a list is, back from a sheet (`catalog-list-back.ts`): in the
 * render that draws it, then once more. Built in the page's injection context.
 */
export function keepCatalogPlaceUnderNotice(
    gridList: () => GridListComponent | undefined
): void {
    const layout = inject(CatalogShowcaseLayoutService);
    const host: HTMLElement = inject(ElementRef).nativeElement;
    const bringBack = createCatalogListBack();
    let shown = untracked(layout.noticeAbove);
    effect(() => {
        const notice = layout.noticeAbove();
        if (notice === shown) return;
        shown = notice;
        const title = untracked(() => gridList()?.topTitle.anchor());
        if (!title) return;
        bringBack({
            place: () => {
                // Its place is counted from the line under the header.
                readCatalogHeaderLine(host);
                gridList()?.topTitle.restore(title);
            },
            settle: () => undefined,
        });
    });
}
