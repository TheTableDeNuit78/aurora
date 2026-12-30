import { asHead, keyOf } from './provider-catalog-head';
import { providerNewTitlesKey } from './provider-new-titles';
import { PROVIDER_RECENT_TYPES, providerRecentKey } from './provider-recent';
import {
    PWA_CATALOG_OBJECT_STORE,
    notePwaCatalogWritten,
} from './pwa-catalog-cache';
import { XTREAM_CONTENT_TYPES } from './xtream-data-source.interface';

/**
 * The lists of an account that leaves, every part of them, and what is kept
 * beside: its newest titles (3.42) and those of its last update (4.68).
 */
export function dropKeptLists(
    database: IDBDatabase,
    playlistId: string
): Promise<void> {
    return new Promise((resolve) => {
        const transaction = database.transaction(
            PWA_CATALOG_OBJECT_STORE,
            'readwrite'
        );
        transaction.oncomplete = () => {
            notePwaCatalogWritten();
            resolve();
        };
        transaction.onerror = () => resolve();
        transaction.onabort = () => resolve();
        const kept = transaction.objectStore(PWA_CATALOG_OBJECT_STORE);
        for (const type of XTREAM_CONTENT_TYPES) {
            const key = keyOf(playlistId, type);
            const request = kept.get(key);
            request.onsuccess = () => {
                const parts = asHead(request.result)?.parts ?? 0;
                for (let part = 0; part < parts; part++)
                    kept.delete(`${key}:${part}`);
                kept.delete(key);
            };
        }
        for (const type of PROVIDER_RECENT_TYPES) {
            kept.delete(providerRecentKey(playlistId, type));
            kept.delete(providerNewTitlesKey(playlistId, type));
        }
    });
}
