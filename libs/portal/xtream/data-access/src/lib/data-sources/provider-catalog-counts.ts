import type { AuroraCatalogType } from '@iptvnator/shared/interfaces';
import {
    asHead,
    keyOf,
    ROWS_PER_PART,
    sourceOf,
    type ProviderListsOwner,
} from './provider-catalog-kept';
import {
    PWA_CATALOG_OBJECT_STORE,
    type PwaCatalogStore,
} from './pwa-catalog-cache';
import { XTREAM_CONTENT_TYPES } from './xtream-data-source.interface';

/**
 * What « Comptes » says of the account (3.54): its films, series and channels,
 * whole, as the PC counts its own. Every part but the last is full: three
 * short reads, never the lists. `null`: one of the three is not kept.
 */
export async function countProviderLists(
    owner: ProviderListsOwner,
    store: PwaCatalogStore,
    playlistId: string
): Promise<Record<AuroraCatalogType, number> | null> {
    const [database, playlist] = await Promise.all([
        store.open?.(),
        owner.getPlaylist(playlistId),
    ]);
    if (!database || !playlist) return null;
    const source = sourceOf(playlist);
    return new Promise((resolve) => {
        const nothing = () => resolve(null);
        const transaction = database.transaction(
            PWA_CATALOG_OBJECT_STORE,
            'readonly'
        );
        transaction.onabort = nothing;
        const kept = transaction.objectStore(PWA_CATALOG_OBJECT_STORE);
        const counts = { live: 0, movie: 0, series: 0 };
        let counted = 0;
        for (const type of XTREAM_CONTENT_TYPES) {
            const key = keyOf(playlistId, type);
            const opening = kept.get(key);
            opening.onerror = nothing;
            opening.onsuccess = () => {
                const head = asHead(opening.result);
                if (!head || head.source !== source) {
                    nothing();
                    return;
                }
                const full = head.parts - 1;
                const last = kept.get(`${key}:${full}`);
                last.onerror = nothing;
                last.onsuccess = () => {
                    if (!Array.isArray(last.result)) {
                        nothing();
                        return;
                    }
                    counts[type] = full * ROWS_PER_PART + last.result.length;
                    if (++counted === XTREAM_CONTENT_TYPES.length)
                        resolve(counts);
                };
            };
        }
    });
}
