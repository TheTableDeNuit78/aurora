import {
    writtenAt,
    type AuroraCatalogType,
} from '@iptvnator/shared/interfaces';
import type { XtreamCredentials } from '../services/xtream-api.service';
import {
    asHead,
    keyOf,
    PROVIDER_LISTS_DAY_MS,
    ROWS_PER_PART,
    sourceOf,
    type KeptHead,
} from './provider-catalog-head';
import {
    PWA_CATALOG_OBJECT_STORE,
    type PwaCatalogStore,
} from './pwa-catalog-cache';

/** The PC's guard: `XTREAM_SYNC_MIN_KEPT_SHARE`, `XTREAM_SYNC_SHRINK_FLOOR`. */
const MIN_KEPT_SHARE = 0.8;
const SHRINK_FLOOR = 50;

/**
 * The head of the lists that stay in front of `rows` new ones; `null`: take
 * those. Refused, the day counts as done, as on the PC: 83 MB are not asked
 * again at each opening. The PC then offers « Appliquer quand même »; the same
 * short list, back a day later, is what this provider has now.
 */
function stays(head: KeptHead, rows: number, now: number): KeptHead | null {
    // Lists kept before they were counted: at least this many.
    const held = head.rows ?? (head.parts - 1) * ROWS_PER_PART;
    if (held < SHRINK_FLOOR || rows >= held * MIN_KEPT_SHARE) return null;
    const { short } = head;
    const same = !!short && rows >= short.rows * MIN_KEPT_SHARE;
    if (same && Math.abs(now - short.since) >= PROVIDER_LISTS_DAY_MS)
        return null;
    return {
        ...head,
        written: writtenAt(head),
        savedAt: now,
        short: same ? short : { rows, since: now },
    };
}

/**
 * Whether the lists kept on this phone stay, because the provider just sent
 * `asked` a much shorter one: one that answers half a list must not take half
 * the catalog away.
 */
export async function refuseShorter(
    store: PwaCatalogStore,
    playlistId: string,
    asked: XtreamCredentials,
    type: AuroraCatalogType,
    rows: number
): Promise<boolean> {
    const database = await store.open?.();
    if (!database) return false;
    return new Promise((resolve) => {
        let refused = false;
        const done = () => resolve(refused);
        const transaction = database.transaction(
            PWA_CATALOG_OBJECT_STORE,
            'readwrite'
        );
        transaction.oncomplete = done;
        transaction.onerror = done;
        transaction.onabort = done;
        const kept = transaction.objectStore(PWA_CATALOG_OBJECT_STORE);
        const key = keyOf(playlistId, type);
        const reading = kept.get(key);
        reading.onsuccess = () => {
            const head = asHead(reading.result);
            if (head?.source !== sourceOf(asked)) return;
            const his = stays(head, rows, Date.now());
            if (!his) return;
            refused = true;
            kept.put(his, key);
        };
    });
}
