import { DestroyRef, ElementRef, inject, untracked } from '@angular/core';
import type { GridListComponent } from '@iptvnator/portal/shared/ui';
import { CatalogShowcaseLayoutService } from '@iptvnator/portal/shared/util';
import { readCatalogHeaderLine } from './catalog-header-line';
import { createCatalogListBack } from './catalog-list-back';

/**
 * C676 A (Hugo, 24 Dec 2026): a notice leaves (the provider or the network
 * back after a cut) and Films or Series, kept below the bar under it, goes back
 * up under the bar; as it comes, the page goes down. The title at the top stays
 * there both ways, as far from the line under the header. The page at its top
 * stays there.
 *
 * Read as the notice is told, before anything moves (`beforeNotice`): once the
 * shell has drawn it, the browser's scroll anchoring has slid the list by the
 * bar's height already. Put back as a list is, back from a sheet
 * (`catalog-list-back.ts`): in the render that draws the page, then once more.
 * Built in the page's injection context.
 */
export function keepCatalogPlaceUnderNotice(
    gridList: () => GridListComponent | undefined
): void {
    const layout = inject(CatalogShowcaseLayoutService);
    const host: HTMLElement = inject(ElementRef).nativeElement;
    const bringBack = createCatalogListBack();
    const stop = layout.beforeNotice(() => {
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
    inject(DestroyRef).onDestroy(stop);
}
