import { computed, inject, type Signal } from '@angular/core';
import type {
    PortalCatalogHiddenTitle,
    PortalCatalogHiddenTitles,
} from '@iptvnator/portal/shared/util';
import {
    hiddenTitleNameOf,
    XtreamHiddenTitlesService,
} from '@iptvnator/portal/xtream/data-access';

/**
 * « Masquer ce titre » on Xtream's Films and Series (C73 B, Hugo, 18 Nov
 * 2026 at 20:05): the screen shown picks the list; the service keeps it and
 * the store filters by it.
 */
export function createXtreamHiddenTitles(
    contentType: Signal<string>,
    hidden = inject(XtreamHiddenTitlesService)
): PortalCatalogHiddenTitles {
    const screen = computed<PortalCatalogHiddenTitle['type'] | null>(() => {
        const type = contentType();
        return type === 'vod' || type === 'series' ? type : null;
    });
    return {
        supported: computed(() => screen() !== null),
        count: computed(() => {
            const shown = screen();
            return shown
                ? hidden.titles().filter((title) => title.type === shown).length
                : 0;
        }),
        hide(item) {
            const shown = screen();
            return shown ? hidden.hide(shown, hiddenTitleNameOf(item)) : null;
        },
        unhide: (title) => hidden.unhide(title),
        unhideShown() {
            const shown = screen();
            if (shown) hidden.unhideAll(shown);
        },
    };
}
