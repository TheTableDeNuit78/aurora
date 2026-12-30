import {
    writtenAt,
    type AuroraCatalogType,
    type XtreamCategory,
} from '@iptvnator/shared/interfaces';
import type { XtreamCredentials } from '../services/xtream-api.service';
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
    type PwaCatalogStore,
} from './pwa-catalog-cache';

/** Values as the provider's JSON gives them, a few of them small lists. */
const sameValue = (one: unknown, other: unknown): boolean =>
    one === other ||
    (typeof one === 'object' && JSON.stringify(one) === JSON.stringify(other));

function sameRow(one: object, other: object | undefined): boolean {
    if (!other) return false;
    const values = Object.entries(one);
    return (
        values.length === Object.keys(other).length &&
        values.every(([name, value]) =>
            sameValue(value, (other as Record<string, unknown>)[name])
        )
    );
}

/**
 * Whether the provider just sent, to the letter, the lists kept on this phone
 * (C729, Hugo, 28 Dec 2026 at 15:11: « si pas de changement pas de maj »).
 * Only their day is then written: neither 84 MB again, nor the open screens
 * read once more for nothing.
 *
 * Read part by part, as `readKept`: each its own task, and the first
 * difference ends it. Any failure reads as « not the same »: they are written.
 */
export async function sameAsKept(
    store: PwaCatalogStore,
    playlistId: string,
    asked: XtreamCredentials,
    type: AuroraCatalogType,
    categories: readonly XtreamCategory[],
    rows: readonly XtreamCachedContentItem[]
): Promise<boolean> {
    const database = await store.open?.();
    if (!database) return false;
    const key = keyOf(playlistId, type);
    const head = await sameHead(
        database,
        key,
        rows,
        (kept) =>
            kept.source === sourceOf(asked) &&
            kept.rows === rows.length &&
            sameValue(kept.categories, categories)
    );
    return head !== null && countDay(database, key, head);
}

/** The head of the lists kept, when `alike` and every row is the same. */
function sameHead(
    database: IDBDatabase,
    key: string,
    rows: readonly XtreamCachedContentItem[],
    alike: (head: KeptHead) => boolean
): Promise<KeptHead | null> {
    return new Promise((resolve) => {
        const different = () => resolve(null);
        const transaction = database.transaction(
            PWA_CATALOG_OBJECT_STORE,
            'readonly'
        );
        transaction.onabort = different;
        const kept = transaction.objectStore(PWA_CATALOG_OBJECT_STORE);
        const opening = kept.get(key);
        opening.onerror = different;
        opening.onsuccess = () => {
            const head = asHead(opening.result);
            if (!head || !alike(head)) {
                different();
                return;
            }
            let part = 0;
            const next = () => {
                if (part === head.parts) {
                    resolve(head);
                    return;
                }
                const from = part * ROWS_PER_PART;
                const reading = kept.get(`${key}:${part}`);
                part++;
                reading.onerror = different;
                reading.onsuccess = () => {
                    const held: unknown = reading.result;
                    const sent = rows.slice(from, from + ROWS_PER_PART);
                    if (
                        Array.isArray(held) &&
                        held.length === sent.length &&
                        sent.every((row, rank) => sameRow(row, held[rank]))
                    )
                        next();
                    else different();
                };
            };
            next();
        };
    });
}

/** `false`: the lists changed, or left, since they were compared. */
function countDay(
    database: IDBDatabase,
    key: string,
    { savedAt }: KeptHead
): Promise<boolean> {
    return new Promise((resolve) => {
        let counted = false;
        const done = () => resolve(counted);
        const transaction = database.transaction(
            PWA_CATALOG_OBJECT_STORE,
            'readwrite'
        );
        transaction.oncomplete = done;
        transaction.onerror = done;
        transaction.onabort = done;
        const kept = transaction.objectStore(PWA_CATALOG_OBJECT_STORE);
        const reading = kept.get(key);
        reading.onsuccess = () => {
            const head = asHead(reading.result);
            if (head?.savedAt !== savedAt) return;
            counted = true;
            // A shorter list refused before is forgotten: the whole one is back.
            kept.put(
                {
                    ...head,
                    written: writtenAt(head),
                    short: undefined,
                    savedAt: Date.now(),
                } satisfies KeptHead,
                key
            );
        };
    });
}
