import { computed } from '@angular/core';
import { PortalCatalogFacade } from '@iptvnator/portal/shared/util';

/**
 * The movies page's banner of the saved-positions read: « Chargement de
 * l'historique de visionnage… » while it runs, « Impossible de mettre à jour
 * la progression. Réessaie. » and Réessayer when it failed. « Masquer les
 * vus », its toolbar and its paused paging left with C348 a (Hugo, 4 Dec
 * 2026); paging stays the provider's own.
 */
export function createCatalogPositionsLoad<C, I, S>(
    catalog: PortalCatalogFacade<C, I, S>
) {
    const supported = computed(
        () => catalog.contentType() === 'vod' && Boolean(catalog.positionsLoad)
    );
    const state = computed(() =>
        supported() ? (catalog.positionsLoad?.loadState() ?? 'idle') : 'ready'
    );
    return {
        supported,
        error: computed(() => state() === 'error' || state() === 'retrying'),
        retrying: computed(() => state() === 'retrying'),
        loading: computed(() => state() === 'idle' || state() === 'loading'),
        retry(): void {
            catalog.positionsLoad?.retryPositions();
        },
    };
}
