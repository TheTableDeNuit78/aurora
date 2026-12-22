import { StalkerStore } from '@iptvnator/portal/stalker/data-access';
import { createStalkerCatalogPositions } from './stalker-catalog-positions';

/**
 * The state of the catalog's positions read and its retry: what the page's
 * banner shows (« Chargement de l'historique de visionnage… », « Impossible
 * de mettre à jour la progression. Réessaie. » → Réessayer). « Masquer les
 * vus » and its bounded page scan left with C348 a (Hugo, 4 Dec 2026).
 */
export function createStalkerCatalogPositionsLoad(
    store: InstanceType<typeof StalkerStore>,
    positions: ReturnType<typeof createStalkerCatalogPositions>
) {
    return {
        loadState: positions.loadState,
        /** Reads the portal's positions again, only after a failed read. */
        retryPositions(): void {
            const id = store.currentPlaylist()?._id;
            if (id && positions.loadState() === 'error')
                void positions.refresh(id).catch(() => undefined);
        },
    };
}
