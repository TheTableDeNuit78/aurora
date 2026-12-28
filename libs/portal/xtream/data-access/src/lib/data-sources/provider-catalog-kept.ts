import { DestroyRef } from '@angular/core';
import { createBrowserUserDataStorage } from '@iptvnator/services';
import { forgetPhoneSourcePins } from '@iptvnator/services/phone-source-pins';
import { forgetPhoneCategories } from '@iptvnator/services/xtream-phone-categories';
import {
    heavyWaits,
    type AuroraCatalogType,
    type XtreamCategory,
} from '@iptvnator/shared/interfaces';
import type { XtreamCredentials } from '../services/xtream-api.service';
import {
    asHead,
    categoryTypeOf,
    credentialsOf,
    keyOf,
    PROVIDER_LISTS_DAY_MS,
    ROWS_PER_PART,
    sourceOf,
    type KeptHead,
} from './provider-catalog-head';
import { sharedAsk, untouched } from './provider-catalog-quiet';
import {
    PROVIDER_RECENT_TYPES,
    keepProviderRecent,
    providerRecentKey,
} from './provider-recent';
import { refuseShorter } from './provider-catalog-shorter';
import { forgetHeardTitles } from './provider-heard-rows';
import type { XtreamCachedContentItem } from './pwa-cached-content';
import {
    PWA_CATALOG_OBJECT_STORE,
    notePwaCatalogWritten,
    type PwaCatalogLists,
    type PwaCatalogStore,
} from './pwa-catalog-cache';
import { normalizePwaCatalogContent } from './pwa-content-metadata';
import type { PwaXtreamDataSource } from './pwa-xtream-data-source';
import {
    XTREAM_CONTENT_TYPES,
    type XtreamContentItem,
} from './xtream-data-source.interface';

export { asHead, keyOf, sourceOf } from './provider-catalog-head';
export { UNTOUCHED_MS } from './provider-catalog-quiet';

/**
 * The provider's own lists, kept on the phone (3.39, Hugo, 23 Dec 2026 at
 * 02:26: « quand je reviens j'ai direct l'écran de chargement »). The phone
 * app has no PC to ask: each new page downloaded the whole catalog again
 * (83 MB) behind the loading screen, which covers Films, Séries, Direct and
 * the search. They now show at once from the phone, and are asked again once
 * a day, behind, as the PC does with its own.
 *
 * Whole and as the provider gave them: « Show French content only » is
 * applied when they are read (`provider-catalog-language`), so the box may
 * change. Beside the PC's catalogs, in the same database — the app's copy
 * leaves it out, too big and downloaded again (`phone-copy.ts`) — but under
 * keys of their own: whoever reads the PC's never meets these.
 *
 * In parts: 107,249 films read back in one block hold the page for 523 ms on
 * the PC, 15 ms at worst in parts of 1,000 (192 ms in all; writing, 2 ms
 * instead of 239). Every failure reads as « nothing kept »: the provider is
 * then asked, as before. Loaded with the first list, never at startup.
 */
export { PROVIDER_LISTS_DAY_MS, ROWS_PER_PART } from './provider-catalog-head';

/** What the data source lends. */
export type ProviderListsOwner = Pick<
    PwaXtreamDataSource,
    | 'apiService'
    | 'applyAuroraCatalog'
    | 'catalogReloadGate'
    | 'categoryCache'
    | 'contentCache'
    | 'getCategories'
    | 'getPlaylist'
    | 'injector'
    | 'reloadOpenCatalogs'
>;

/** A part of the lists, ready for the screens; `categories`: all of them. */
type TakeKeptRows = (
    rows: XtreamContentItem[],
    categories: readonly XtreamCategory[]
) => void;

/** Each part is its own task. `null`: what was taken before is to drop. */
function readKept(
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
            for (let part = 0; part < parts; part++) {
                const request = store.get(`${key}:${part}`);
                request.onerror = nothing;
                request.onsuccess = () => {
                    // One part missing: nothing kept, never a list with a hole.
                    if (!Array.isArray(request.result)) {
                        nothing();
                        return;
                    }
                    take(
                        normalizePwaCatalogContent(request.result, type),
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
 * One transaction: a page closed midway, or no room left, keeps the lists
 * that were there. Each part waits for the one before, so the page breathes.
 */
function writeKept(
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

/** The lists of this session, asked again once a day. */
interface FollowedLists {
    readonly playlistId: string;
    readonly type: AuroraCatalogType;
    savedAt: number;
}

interface Following {
    readonly lists: Map<string, FollowedLists>;
    asking: boolean;
}

const followings = new WeakMap<ProviderListsOwner, Following>();

/**
 * Their 83 MB wait for the Wi-Fi, unless he said otherwise (4.16). A clock set
 * back never leaves lists « of tomorrow » for good.
 */
const isDue = ({ savedAt }: FollowedLists): boolean =>
    !heavyWaits() && Math.abs(Date.now() - savedAt) >= PROVIDER_LISTS_DAY_MS;

/**
 * Lists of a day are asked again at once, behind what they show; and when the
 * app comes back, for one left open for days.
 */
function follow(
    owner: ProviderListsOwner,
    store: PwaCatalogStore,
    lists: FollowedLists
): void {
    let following = followings.get(owner);
    if (!following) {
        const started: Following = { lists: new Map(), asking: false };
        following = started;
        followings.set(owner, started);
        const back = () => {
            if (!document.hidden) void askDueAgain(owner, store, started);
        };
        document.addEventListener('visibilitychange', back);
        owner.injector
            .get(DestroyRef)
            .onDestroy(() =>
                document.removeEventListener('visibilitychange', back)
            );
    }
    following.lists.set(keyOf(lists.playlistId, lists.type), lists);
    void askDueAgain(owner, store, following);
}

/** One list after the other, each tried once: a failure waits for the next time. */
async function askDueAgain(
    owner: ProviderListsOwner,
    store: PwaCatalogStore,
    following: Following
): Promise<void> {
    if (following.asking) return;
    following.asking = true;
    const tried = new Set<FollowedLists>();
    try {
        for (;;) {
            const due = [...following.lists.values()].find(
                (lists) => isDue(lists) && !tried.has(lists)
            );
            if (!due) return;
            tried.add(due);
            await askAgain(owner, store, due).catch(() => undefined);
        }
    } finally {
        following.asking = false;
    }
}

async function askAgain(
    owner: ProviderListsOwner,
    store: PwaCatalogStore,
    lists: FollowedLists
): Promise<void> {
    const { playlistId, type } = lists;
    // Neither the film, nor its connection, nor his finger is disturbed.
    await untouched(owner.catalogReloadGate);
    // The Wi-Fi may have gone during a whole film.
    if (!isDue(lists)) return;
    const came = await askProviderLists(owner, store, playlistId, type);
    if (!came || came === 'shorter') return;
    await owner.catalogReloadGate();
    owner.reloadOpenCatalogs(playlistId);
}

/**
 * Asked at once, kept, and this session's when it holds this type: the day's
 * update, or « Préparer » (4.15). `null`: nothing to take, he keeps his;
 * `'shorter'`: he keeps his too, much longer than what came.
 */
export function askProviderLists(
    owner: ProviderListsOwner,
    store: PwaCatalogStore,
    playlistId: string,
    type: AuroraCatalogType
): Promise<PwaCatalogLists | 'shorter' | null> {
    const key = keyOf(playlistId, type);
    return sharedAsk(owner, key, async () => {
        const playlist = await owner.getPlaylist(playlistId);
        if (!playlist) return null;
        const asked = credentialsOf(playlist);
        // A failure says nothing on the screen by itself.
        const quiet = { suppressErrorLog: true };
        const categories = await owner.apiService.getCategories(
            asked,
            categoryTypeOf(type),
            quiet
        );
        const rows: readonly XtreamCachedContentItem[] =
            await owner.apiService.getStreams(asked, type, quiet);
        const followed = followings.get(owner)?.lists.get(key);
        if (
            rows.length > 0 &&
            (await refuseShorter(store, playlistId, asked, type, rows.length))
        ) {
            if (followed) followed.savedAt = Date.now();
            return 'shorter';
        }
        if (
            !(await keep(
                owner,
                store,
                playlistId,
                asked,
                type,
                categories,
                rows
            ))
        )
            return null;
        if (followed) followed.savedAt = Date.now();
        const items = normalizePwaCatalogContent(rows, type);
        // Left by the session meanwhile: its next opening reads them.
        if (owner.contentCache.has(`${playlistId}-${type}-content`))
            owner.applyAuroraCatalog(playlistId, type, { categories, items });
        return { categories, items };
    });
}

/**
 * `false`: lists not to take. Empty ones never replace good ones, and the
 * account may have left, or changed, while they came. No room: they still
 * show, for this session.
 */
async function keep(
    owner: ProviderListsOwner,
    store: PwaCatalogStore,
    playlistId: string,
    asked: XtreamCredentials,
    type: AuroraCatalogType,
    categories: XtreamCategory[],
    rows: readonly XtreamCachedContentItem[]
): Promise<boolean> {
    if (categories.length === 0 || rows.length === 0) return false;
    const source = sourceOf(asked);
    const playlist = await owner.getPlaylist(playlistId);
    if (!playlist || sourceOf(playlist) !== source) return false;
    const database = await store.open?.();
    if (database) {
        await writeKept(
            database,
            playlistId,
            type,
            { savedAt: Date.now(), source, categories },
            rows
        );
        // The Home's newest titles, a few rows of them (3.42).
        await keepProviderRecent(
            database,
            playlistId,
            type,
            source,
            categories,
            rows
        );
    }
    return true;
}

/**
 * The lists kept on this phone, part by part, for who keeps none of their rows
 * (3.51, `pwa-kept-title-match`). `null`: none, or another provider's.
 */
export async function readProviderLists(
    owner: Pick<ProviderListsOwner, 'getPlaylist'>,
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
 * The lists kept on this phone, into the session's; asked again behind when
 * they are a day old. `false`: none, or another provider's.
 */
export async function openProviderLists(
    owner: ProviderListsOwner,
    store: PwaCatalogStore,
    playlistId: string,
    type: AuroraCatalogType,
    phase?: (phase: string) => void
): Promise<boolean> {
    phase?.('loading-cached');
    const items: XtreamContentItem[] = [];
    const kept = await readProviderLists(
        owner,
        store,
        playlistId,
        type,
        (rows) => {
            for (const row of rows) items.push(row);
        }
    );
    if (!kept) return false;
    const { savedAt, categories } = kept;
    owner.applyAuroraCatalog(playlistId, type, { categories, items });
    follow(owner, store, { playlistId, type, savedAt });
    return true;
}

/** `rows`: what the provider just gave `credentials`, untouched. */
export async function keepProviderLists(
    owner: ProviderListsOwner,
    store: PwaCatalogStore,
    playlistId: string,
    credentials: XtreamCredentials,
    type: AuroraCatalogType,
    rows: readonly XtreamCachedContentItem[]
): Promise<void> {
    const categoryType = categoryTypeOf(type);
    // A favorite brings its titles before any screen asked the categories;
    // the session holds them whole, the call gives them under the box.
    await owner.getCategories(playlistId, credentials, categoryType);
    const categories =
        owner.categoryCache.get(`${playlistId}-${categoryType}-categories`) ??
        [];
    const taken = await keep(
        owner,
        store,
        playlistId,
        credentials,
        type,
        categories,
        rows
    );
    if (taken) follow(owner, store, { playlistId, type, savedAt: Date.now() });
}

/**
 * An account that leaves takes its lists with it, his categories (4.5) and the
 * copies he pinned there (4.34), and the titles heard in it, by his PCs (4.7)
 * and by this phone (4.8).
 */
export async function forgetProviderLists(
    owner: ProviderListsOwner,
    store: PwaCatalogStore,
    playlistId: string
): Promise<void> {
    const storage = createBrowserUserDataStorage();
    forgetPhoneCategories(storage, playlistId);
    forgetPhoneSourcePins(storage, playlistId);
    forgetHeardTitles(playlistId);
    const following = followings.get(owner);
    const database = await store.open?.();
    if (!database) return;
    await new Promise<void>((resolve) => {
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
            following?.lists.delete(key);
            const request = kept.get(key);
            request.onsuccess = () => {
                const parts = asHead(request.result)?.parts ?? 0;
                for (let part = 0; part < parts; part++)
                    kept.delete(`${key}:${part}`);
                kept.delete(key);
            };
        }
        for (const type of PROVIDER_RECENT_TYPES)
            kept.delete(providerRecentKey(playlistId, type));
    });
}
