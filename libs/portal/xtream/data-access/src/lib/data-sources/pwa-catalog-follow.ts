import type { DestroyRef } from '@angular/core';
import type { AuroraCatalogType } from '@iptvnator/shared/interfaces';
import { pwaCatalogListsOf } from './pwa-catalog-cache';
import type { PwaXtreamDataSource } from './pwa-xtream-data-source';

/**
 * 3R-TEL-CATEGORIES-PC-VERS-TEL-F5 (Hugo, 8 Dec 2026 at 22:16, TESTS.md: « x
 * mais si je fais l'inverse cache sur pc rien n'est envoye au portable
 * naormal? »): a category hidden or shown on the PC reached its server within
 * 2 s (`hosted-catalog-push.ts`), but the phone read each catalog of the PC
 * once per session (`openAuroraCatalog`). It now asks again whether each
 * catalog it opened changed — at once when the app comes back (shown again,
 * focused, online), and every 15 s while it is shown, the rhythm of the
 * sources' sync (`source-sync.service.ts`). Each ask is one `GET` with
 * `If-None-Match` per type opened, answered `304` from the server's memory
 * when nothing changed. Loaded on demand: the startup bytes stay as they were.
 */
export const PWA_CATALOG_FOLLOW_MS = 15_000;

/** Two passes closer than this are one (focus and visibility come together). */
export const PWA_CATALOG_FOLLOW_GAP_MS = 1_000;

/** A catalog of the PC this session opened, and where it is asked for. */
export interface FollowedPcCatalog {
    readonly playlistId: string;
    readonly type: AuroraCatalogType;
    readonly url: string;
}

/** What a pass reads of the data source. */
export type PcCatalogFollowSource = Pick<
    PwaXtreamDataSource,
    'categoryCache' | 'refreshAuroraCatalog'
>;

/**
 * One pass: each followed catalog whose lists this session read from the PC
 * asks, with their version, whether the PC's changed; the data source applies
 * a new one and its open lists read it again. Lists from the provider (no
 * version), or not read yet: nothing asked. One after the other, never thrown.
 */
export async function refreshFollowedCatalogs(
    source: PcCatalogFollowSource,
    followed: Iterable<FollowedPcCatalog>
): Promise<void> {
    for (const { playlistId, type, url } of [...followed]) {
        const categoryType = type === 'movie' ? 'vod' : type;
        const version = pwaCatalogListsOf(
            source.categoryCache.get(`${playlistId}-${categoryType}-categories`)
        )?.version;
        if (!version) continue;
        await source.refreshAuroraCatalog(playlistId, type, url, version);
    }
}

/**
 * Runs `pass` when the page comes back (shown again, focused, online) and
 * every `everyMs` while it is shown; never while hidden, never two at once,
 * never twice within `PWA_CATALOG_FOLLOW_GAP_MS`. Returns what stops it.
 */
export function followPcCatalogs(
    pass: () => Promise<void>,
    view: Window = window,
    everyMs: number = PWA_CATALOG_FOLLOW_MS,
    now: () => number = Date.now
): () => void {
    let running = false;
    let startedAt = Number.NEGATIVE_INFINITY;
    const run = () => {
        if (view.document.hidden || running) return;
        const at = now();
        if (at - startedAt < PWA_CATALOG_FOLLOW_GAP_MS) return;
        running = true;
        startedAt = at;
        void pass()
            .catch(() => undefined)
            .finally(() => {
                running = false;
            });
    };
    const timer = view.setInterval(run, everyMs);
    view.addEventListener('focus', run);
    view.addEventListener('online', run);
    view.document.addEventListener('visibilitychange', run);
    return () => {
        view.clearInterval(timer);
        view.removeEventListener('focus', run);
        view.removeEventListener('online', run);
        view.document.removeEventListener('visibilitychange', run);
    };
}

/** The lists already followed: each catalog opened asks, one follow each. */
const following = new WeakSet<ReadonlyMap<string, FollowedPcCatalog>>();

/**
 * Follows the catalogs in `followed` (read again at each pass: an account
 * the session forgot is no longer asked) until `destroyRef` is destroyed —
 * once for a list, however many catalogs open (the data source asks at
 * each, so a chunk that did not load is tried again with the next one).
 * Already destroyed — the chunk loaded after the app was torn down —:
 * nothing is left running.
 */
export function followPcCatalogsUntil(
    source: PcCatalogFollowSource,
    followed: ReadonlyMap<string, FollowedPcCatalog>,
    destroyRef: Pick<DestroyRef, 'onDestroy'>,
    view: Window = window
): void {
    if (following.has(followed)) return;
    following.add(followed);
    const stop = followPcCatalogs(
        () => refreshFollowedCatalogs(source, followed.values()),
        view
    );
    try {
        destroyRef.onDestroy(stop);
    } catch {
        stop();
    }
}
