import { computed, inject, Signal } from '@angular/core';
import { HeardFrenchTitles, SettingsStore } from '@iptvnator/services';
import type { ShownCollectionRows } from '@iptvnator/portal/shared/data-access';
import { UnifiedCollectionItem } from '@iptvnator/portal/shared/util';
import { withoutForeignLanguageTitles } from '@iptvnator/shared/interfaces';

/**
 * The rows a collection shows under "Show French content only": a favorite or
 * a history row whose title is of another language is hidden (choice C56 B,
 * Hugo, 18 Nov 2026 at 01:07: « Tu peux me cacher les favoris, les reprises,
 * etc. »), at once, ticked or unticked — unless the desktop's listening heard
 * it in French, as the catalog shows it (C142 a). Hidden, never removed: the
 * page's Clear empties only what is shown, and a drag keeps the hidden rows'
 * slots. The page and the Favourites' suggestions both read it; call it in an
 * injection context.
 */
export function frenchOnlyCollectionItems(
    items: Signal<readonly UnifiedCollectionItem[]>
): Signal<readonly UnifiedCollectionItem[]> {
    const shown = shownCollectionRows();
    return computed(() => shown(items()));
}

/** The same on any rows: a Clear reads more of them than the page does. */
export function shownCollectionRows(): ShownCollectionRows {
    const settings = inject(SettingsStore);
    const heard = inject(HeardFrenchTitles);
    return (rows) =>
        withoutForeignLanguageTitles(
            rows,
            settings.showFrenchContentOnly?.() !== false,
            (item) => item.name,
            (item) =>
                item.sourceType === 'xtream' &&
                heard.has(
                    item.playlistId,
                    item.contentType,
                    item.xtreamId,
                    item.name,
                    item.categoryId
                )
        );
}
