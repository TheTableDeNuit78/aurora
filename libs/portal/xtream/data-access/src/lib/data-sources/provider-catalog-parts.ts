import type {
    AuroraCatalogType,
    XtreamCategory,
} from '@iptvnator/shared/interfaces';
import {
    asHead,
    keyOf,
    ROWS_PER_PART,
    sourceOf,
    type KeptHead,
} from './provider-catalog-head';
import type { XtreamCachedContentItem } from './pwa-cached-content';
import {
    PWA_CATALOG_OBJECT_STORE,
    notePwaCatalogWritten,
    type PwaCatalogStore,
} from './pwa-catalog-cache';
import {
    completePwaCatalogContent,
    slimProviderRows,
} from './pwa-content-metadata';
import type { PwaXtreamDataSource } from './pwa-xtream-data-source';
import type { XtreamContentItem } from './xtream-data-source.interface';

// How the lists kept on the phone are read and written, a head then its parts;
// why in parts: `provider-catalog-kept`.

/** A part of the lists, ready for the screens; `categories`: all of them. */
export type TakeKeptRows = (
    rows: XtreamContentItem[],
    categories: readonly XtreamCategory[]
) => void;

/** The probe's: which of the two copies is read. */
const probed = (): string =>
    globalThis.localStorage?.getItem('synthetic-light') === '3' ? 'slim:' : '';

/** Each part is its own task. `null`: what was taken before is to drop. */
export function readKept(
    database: IDBDatabase,
    playlistId: string,
    type: AuroraCatalogType,
    source: string,
    take: TakeKeptRows
): Promise<Pick<KeptHead, 'savedAt' | 'categories'> | null> {
    return new Promise((resolve) => {
        const key = keyOf(playlistId, type);
        const nothing = () => resolve(null);
        const transaction = database.transaction(
            PWA_CATALOG_OBJECT_STORE,
            'readonly'
        );
        transaction.onabort = nothing;
        const store = transaction.objectStore(PWA_CATALOG_OBJECT_STORE);
        const opening = store.get(key);
        opening.onerror = nothing;
        opening.onsuccess = () => {
            const head = asHead(opening.result);
            if (!head || head.source !== source) {
                nothing();
                return;
            }
            const { savedAt, categories, parts } = head;
            let read = 0;
            const copy = probed();
            for (let part = 0; part < parts; part++) {
                const request = store.get(`${copy}${key}:${part}`);
                request.onerror = nothing;
                request.onsuccess = () => {
                    // One part missing: nothing kept, never a list with a hole.
                    if (!Array.isArray(request.result)) {
                        nothing();
                        return;
                    }
                    // Each answer is a copy of its own: completed in place.
                    take(
                        completePwaCatalogContent(request.result, type),
                        categories
                    );
                    // The answers of a transaction come in order.
                    if (++read === parts) resolve({ savedAt, categories });
                };
            }
        };
    });
}

/**
 * The lists kept on this phone, part by part, for who keeps none of their rows
 * (3.51, `pwa-kept-title-match`). `null`: none, or another provider's.
 */
export async function readProviderLists(
    owner: Pick<PwaXtreamDataSource, 'getPlaylist'>,
    store: PwaCatalogStore,
    playlistId: string,
    type: AuroraCatalogType,
    take: TakeKeptRows
): Promise<Pick<KeptHead, 'savedAt' | 'categories'> | null> {
    const [database, playlist] = await Promise.all([
        store.open?.(),
        owner.getPlaylist(playlistId),
    ]);
    if (!database || !playlist) return null;
    return readKept(database, playlistId, type, sourceOf(playlist), take);
}

/**
 * One transaction: a page closed midway, or no room left, keeps the lists
 * that were there. Each part waits for the one before, so the page breathes.
 */
export function writeKept(
    database: IDBDatabase,
    playlistId: string,
    type: AuroraCatalogType,
    lists: Pick<KeptHead, 'savedAt' | 'source' | 'categories'>,
    rows: readonly XtreamCachedContentItem[]
): Promise<boolean> {
    return new Promise((resolve) => {
        const key = keyOf(playlistId, type);
        const parts = Math.ceil(rows.length / ROWS_PER_PART);
        const transaction = database.transaction(
            PWA_CATALOG_OBJECT_STORE,
            'readwrite'
        );
        transaction.oncomplete = () => {
            // Channels answer no film or series title.
            if (type !== 'live') notePwaCatalogWritten();
            resolve(true);
        };
        transaction.onerror = () => resolve(false);
        transaction.onabort = () => resolve(false);
        const store = transaction.objectStore(PWA_CATALOG_OBJECT_STORE);
        const before = store.get(key);
        before.onsuccess = () => {
            const partsBefore = asHead(before.result)?.parts ?? 0;
            let part = 0;
            const next = () => {
                if (part < parts) {
                    const from = part * ROWS_PER_PART;
                    const put = store.put(
                        rows.slice(from, from + ROWS_PER_PART),
                        `${key}:${part}`
                    );
                    store.put(
                        slimProviderRows(
                            rows.slice(from, from + ROWS_PER_PART),
                            type
                        ),
                        `slim:${key}:${part}`
                    );
                    part++;
                    put.onsuccess = next;
                    return;
                }
                for (let gone = parts; gone < partsBefore; gone++)
                    store.delete(`${key}:${gone}`);
                store.put(
                    { ...lists, parts, rows: rows.length } satisfies KeptHead,
                    key
                );
            };
            next();
        };
    });
}
