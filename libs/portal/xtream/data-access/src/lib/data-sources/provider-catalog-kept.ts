import { DestroyRef } from '@angular/core';
import {
    createBrowserUserDataStorage,
    SettingsStore,
} from '@iptvnator/services';
import { forgetPhoneSourcePins } from '@iptvnator/services/phone-source-pins';
import { forgetPhoneCategories } from '@iptvnator/services/xtream-phone-categories';
import {
    heavyWaits,
    type AuroraCatalogType,
    type XtreamCategory,
} from '@iptvnator/shared/interfaces';
import type { XtreamCredentials } from '../services/xtream-api.service';
import { forgetInTheBase, keepInTheBase } from './provider-catalog-base';
import {
    asHead,
    categoryTypeOf,
    credentialsOf,
    keyOf,
    readProviderHead,
    sourceOf,
    type KeptHead,
} from './provider-catalog-head';
import {
    followPeriod,
    isAged,
    type PeriodSettings,
} from './provider-catalog-due';
import {
    readKept,
    writeKept,
    type TakeKeptRows,
} from './provider-catalog-parts';
import { sharedAsk, untouched } from './provider-catalog-quiet';
import {
    PROVIDER_RECENT_TYPES,
    keepProviderRecent,
    providerRecentKey,
} from './provider-recent';
import { sameAsKept } from './provider-catalog-same';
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
 * the search. They now show at once from the phone, and are asked again
 * behind, as often as he chose (`provider-catalog-due`), as the PC does with
 * its own.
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

/** The lists of this session, asked again once as old as he chose (4.43). */
interface FollowedLists {
    readonly playlistId: string;
    readonly type: AuroraCatalogType;
    savedAt: number;
    /** Last asked, whatever came. */
    triedAt?: number;
}

interface Following {
    readonly lists: Map<string, FollowedLists>;
    /** Accounts whose new lists wait for a film's end to reach the screens. */
    readonly unshown: Set<string>;
    readonly settings: PeriodSettings;
    asking: boolean;
    /** Sets the timer of an app left open again. */
    arm: () => void;
}

const followings = new WeakMap<ProviderListsOwner, Following>();

type Since = (lists: FollowedLists) => number;
const lastKept: Since = ({ savedAt }) => savedAt;
/** By itself, lists that failed wait their whole turn: never 83 MB in a loop. */
const lastAsked: Since = ({ savedAt, triedAt = savedAt }) =>
    Math.max(savedAt, triedAt);

/** On mobile data as on Wi-Fi (C729), but where he or Android spares it (4.16). */
const isDue = (
    { settings }: Following,
    lists: FollowedLists,
    since: Since
): boolean => !heavyWaits() && isAged(settings, since(lists));

/**
 * Lists of age are asked again at once, behind what they show; when the app
 * comes back; and, left open, when their time comes (`followPeriod`).
 */
function follow(
    owner: ProviderListsOwner,
    store: PwaCatalogStore,
    lists: FollowedLists
): void {
    let following = followings.get(owner);
    if (!following) {
        const settings = owner.injector.get(SettingsStore);
        const started: Following = {
            lists: new Map(),
            unshown: new Set(),
            settings,
            asking: false,
            arm: () => undefined,
        };
        following = started;
        followings.set(owner, started);
        started.arm = followPeriod(
            owner.injector,
            settings,
            () =>
                started.lists.size > 0
                    ? Math.min(...[...started.lists.values()].map(lastAsked))
                    : null,
            () => void askDueAgain(owner, store, started, lastAsked)
        );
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
    void keepInTheBase(owner, lists.playlistId, lists.type);
}

/** One list after the other, each tried once: a failure waits for the next time. */
async function askDueAgain(
    owner: ProviderListsOwner,
    store: PwaCatalogStore,
    following: Following,
    since: Since = lastKept
): Promise<void> {
    if (following.asking) return;
    following.asking = true;
    const tried = new Set<FollowedLists>();
    try {
        for (;;) {
            const due = [...following.lists.values()].find(
                (lists) => isDue(following, lists, since) && !tried.has(lists)
            );
            if (!due) return;
            tried.add(due);
            await askAgain(owner, store, following, due, since).catch(
                () => undefined
            );
        }
    } finally {
        following.asking = false;
        following.arm();
    }
}

async function askAgain(
    owner: ProviderListsOwner,
    store: PwaCatalogStore,
    following: Following,
    lists: FollowedLists,
    since: Since
): Promise<void> {
    const { playlistId, type } = lists;
    // Neither the film, nor its connection, nor his finger is disturbed.
    await untouched(owner.catalogReloadGate);
    // During a whole film, the Wi-Fi may have gone, or the phone grown hot.
    if (!isDue(following, lists, since)) return;
    lists.triedAt = Date.now();
    const came = await askProviderLists(owner, store, playlistId, type);
    if (!came || typeof came === 'string') return;
    const { unshown } = following;
    unshown.add(playlistId);
    await owner.catalogReloadGate();
    // « Rafraîchir », pressed under this film, may have shown them since.
    if (unshown.delete(playlistId)) owner.reloadOpenCatalogs(playlistId);
}

/** Whether new lists still waited for a film's end; whoever asks shows them. */
export const takeUnshown = (
    owner: ProviderListsOwner,
    playlistId: string
): boolean => followings.get(owner)?.unshown.delete(playlistId) ?? false;

/**
 * Asked at once, kept, and this session's when it holds this type: the day's
 * update, or « Préparer » (4.15). `null`: nothing to take, he keeps his;
 * `'shorter'`: he keeps his too, much longer than what came; `'same'`: what
 * came is what he has, nothing to write nor to show again.
 */
export function askProviderLists(
    owner: ProviderListsOwner,
    store: PwaCatalogStore,
    playlistId: string,
    type: AuroraCatalogType
): Promise<PwaCatalogLists | 'same' | 'shorter' | null> {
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
            await sameAsKept(store, playlistId, asked, type, categories, rows)
        ) {
            if (followed) followed.savedAt = Date.now();
            return 'same';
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
        void keepInTheBase(owner, playlistId, type);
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
 * they are of age. `false`: none, or another provider's.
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

/**
 * The Home shows a few rows of them (`provider-recent`): followed without
 * being read, and, followed already, looked at again. `false`: none, or
 * another provider's.
 */
export async function followProviderLists(
    owner: ProviderListsOwner,
    store: PwaCatalogStore,
    playlistId: string,
    type: AuroraCatalogType
): Promise<boolean> {
    const isFollowed = () =>
        followings.get(owner)?.lists.has(keyOf(playlistId, type)) ?? false;
    if (!isFollowed()) {
        const head = await readProviderHead(owner, store, playlistId, type);
        if (!head) return false;
        // A screen may have opened them meanwhile.
        if (!isFollowed()) {
            follow(owner, store, { playlistId, type, savedAt: head.savedAt });
            return true;
        }
    }
    const following = followings.get(owner);
    if (following) void askDueAgain(owner, store, following, lastAsked);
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
    // Behind: its titles leave the app's database one lot after the other.
    void forgetInTheBase(playlistId);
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
