import { computed, type Signal } from '@angular/core';
import type { PortalCatalogItemProgress } from '@iptvnator/portal/shared/util';

const sameProgress = (
    a: PortalCatalogItemProgress,
    b: PortalCatalogItemProgress
): boolean =>
    a.progress === b.progress &&
    a.watchState === b.watchState &&
    a.seriesBadge?.kind === b.seriesBadge?.kind &&
    a.seriesBadge?.code === b.seriesBadge?.code;

/**
 * The page's titles with their progress, as its cards read them. A title keeps
 * its object for as long as it and its progress stay the same (5-FILMS-F3):
 * made anew at each page more of the infinite scroll, every card already there
 * worked its labels out again, which the grid keeps by object.
 */
export function createCatalogItemsWithProgress<T extends object>(
    items: Signal<readonly T[] | null | undefined>,
    progressOf: (item: T) => PortalCatalogItemProgress
) {
    const cards = new WeakMap<
        T,
        {
            readonly progress: PortalCatalogItemProgress;
            readonly card: T & PortalCatalogItemProgress;
        }
    >();
    return computed(() =>
        (items() ?? []).map((item) => {
            const progress = progressOf(item);
            const kept = cards.get(item);
            if (kept && sameProgress(kept.progress, progress)) return kept.card;
            const card = { ...item, ...progress };
            cards.set(item, { progress, card });
            return card;
        })
    );
}
