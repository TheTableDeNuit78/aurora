import {
    keepXtreamNewTitles,
    readXtreamNewTitlesList,
    SettingsStore,
    XTREAM_NEW_TITLES_LIST_MAX,
} from '@iptvnator/services';
import type {
    AuroraCatalogType,
    XtreamCategory,
} from '@iptvnator/shared/interfaces';
import { frenchOnlyBox, type PcCatalogOwner } from './pc-catalog-language';
import { sourceOf } from './provider-catalog-head';
import type { ProviderListsOwner } from './provider-catalog-kept';
import {
    providerCategoriesUnderBox,
    providerRowsUnderBox,
} from './provider-catalog-language';
import { readKept } from './provider-catalog-parts';
import {
    listedRows,
    providerCategoryChoices,
} from './provider-category-choices';
import { addedAt, type ProviderRecentType } from './provider-recent';
import type { XtreamCachedContentItem } from './pwa-cached-content';
import {
    PWA_CATALOG_OBJECT_STORE,
    type PwaCatalogStore,
} from './pwa-catalog-cache';
import { cachedContentIdentity } from './pwa-collection-identity';
import { normalizePwaCatalogContent } from './pwa-content-metadata';
import type { XtreamNewTitlesHeld } from './xtream-data-source.interface';

/**
 * The « Nouveautés » page of the phone app, which has no PC (4.68). What an
 * update adds is known when the lists come, the ones before still there: its
 * rows are kept apart then, and the page reads them alone — never the 107,249
 * films to find 40. The PC's list (`xtream-new-titles-list`) says which update
 * they are of; the Home's « Nouveautés › » follows it.
 *
 * In every language, his box and his categories applied when they are read.
 */
interface KeptNewTitles {
    readonly source: string;
    /** All those of the type. */
    readonly categories: readonly XtreamCategory[];
    /** As the provider gave them, the newest first. */
    readonly rows: readonly XtreamCachedContentItem[];
}

/** The page shows 300 of a kind; the box may leave most of an update out. */
const ROWS_MAX = 2_000;

/** Films, then series, sometimes a whole film in between: one update. */
const ONE_UPDATE_MS = 12 * 60 * 60 * 1000;

export const providerNewTitlesKey = (
    playlistId: string,
    type: ProviderRecentType
): string => `provider:${playlistId}:new:${type}`;

/** Whose lists, and which. */
export interface NewTitlesOf {
    readonly playlistId: string;
    readonly type: ProviderRecentType;
    readonly source: string;
}

/**
 * What an update adds to a type. The titles he had are read now, before the
 * new lists take their place; called once these are written, the answer keeps
 * the new ones and says how many. Channels have none; a failure says none.
 *
 * `since`: when this update began. Its films and its series join; the next
 * update of either starts the page again.
 */
export async function watchNewTitles(
    owner: Pick<ProviderListsOwner, 'contentCache' | 'injector'>,
    store: PwaCatalogStore,
    lists: Omit<NewTitlesOf, 'type'> & { readonly type: AuroraCatalogType }
): Promise<
    (
        categories: readonly XtreamCategory[],
        rows: readonly XtreamCachedContentItem[],
        since?: number
    ) => Promise<number>
> {
    const { type } = lists;
    if (type === 'live') return async () => 0;
    const of: NewTitlesOf = { ...lists, type };
    const held = await titlesHeld(owner, store, of).catch(() => null);
    return (categories, rows, since) =>
        keepNewTitles(owner, store, of, categories, rows, held, since).catch(
            () => 0
        );
}

/**
 * The titles he had, from this session, else from the phone. `null`: none — a
 * first catalog is not « 107,249 new films ».
 */
async function titlesHeld(
    owner: Pick<ProviderListsOwner, 'contentCache'>,
    store: PwaCatalogStore,
    { playlistId, type, source }: NewTitlesOf
): Promise<ReadonlySet<number> | null> {
    const ids = new Set<number>();
    const note = (rows: readonly XtreamCachedContentItem[]) => {
        for (const row of rows) ids.add(cachedContentIdentity(row, type));
    };
    const session = owner.contentCache.get(`${playlistId}-${type}-content`);
    if (session?.length) {
        note(session);
        return ids;
    }
    const database = await store.open?.();
    const kept =
        database && (await readKept(database, playlistId, type, source, note));
    return kept ? ids : null;
}

/** Each title once: the provider may file one in two categories. */
function eachOnce<T extends XtreamCachedContentItem>(
    rows: readonly T[],
    type: AuroraCatalogType
): Map<number, T> {
    const titles = new Map<number, T>();
    for (const row of rows) {
        const id = cachedContentIdentity(row, type);
        if (id > 0 && !titles.has(id)) titles.set(id, row);
    }
    return titles;
}

/**
 * The lists that came, just written: what `held` had not is kept for the page.
 * How many of them his screens list, as the page and « à jour : 3 nouveaux
 * films » say. None: the page keeps the last ones, less those now gone.
 */
async function keepNewTitles(
    owner: Pick<ProviderListsOwner, 'injector'>,
    store: PwaCatalogStore,
    of: NewTitlesOf,
    categories: readonly XtreamCategory[],
    rows: readonly XtreamCachedContentItem[],
    held: ReadonlySet<number> | null,
    since = Date.now() - ONE_UPDATE_MS
): Promise<number> {
    const { playlistId, type, source } = of;
    const came = held
        ? rows.filter((row) => !held.has(cachedContentIdentity(row, type)))
        : [];
    const listed = (some: XtreamCachedContentItem[]) =>
        eachOnce(
            listedRows(
                some,
                categories,
                frenchOnlyBox(owner.injector.get(SettingsStore)),
                providerCategoryChoices(playlistId, type)
            ),
            type
        );
    const added = came.length > 0 ? listed(came).size : 0;
    const database = await store.open?.();
    if (!database) return added;
    if (added === 0) {
        await dropGone(database, of, categories, rows);
        return 0;
    }

    const now = Date.now();
    const newest = came
        .map((row) => ({ row, at: addedAt(row, type, now) }))
        // Of one date: the provider's order, as on the PC (`newestAddedIds`).
        .sort((left, right) => right.at - left.at)
        .slice(0, ROWS_MAX)
        .map(({ row }) => row);
    // No room for them: the page keeps the update it had.
    if (!(await put(database, of, { source, categories, rows: newest })))
        return added;
    const ids = [...listed(newest).keys()];
    const before = readXtreamNewTitlesList(globalThis.localStorage);
    const mine = before?.accounts.find(
        (account) => account.playlistId === playlistId
    );
    const again = (type === 'movie' ? mine?.movies : mine?.series)?.length;
    keepXtreamNewTitles(
        globalThis.localStorage,
        [
            {
                playlistId,
                movies: type === 'movie' ? ids : [],
                series: type === 'series' ? ids : [],
            },
        ],
        !!before && before.at >= since && !again
    );
    return added;
}

/** What the page shows of a type, under his box and his categories as now. */
export async function readNewTitles(
    owner: ProviderListsOwner & PcCatalogOwner,
    store: PwaCatalogStore,
    playlistId: string,
    type: ProviderRecentType
): Promise<XtreamNewTitlesHeld> {
    const [database, playlist] = await Promise.all([
        store.open?.(),
        owner.getPlaylist(playlistId),
    ]);
    const kept = database ? await read(database, playlistId, type) : null;
    if (!kept || !playlist || kept.source !== sourceOf(playlist))
        return { rows: [], categories: [] };
    const { categories } = kept;
    const listed = providerRowsUnderBox(
        owner,
        playlistId,
        type,
        normalizePwaCatalogContent(kept.rows, type),
        categories
    );
    return {
        rows: [...eachOnce(listed, type).values()].slice(
            0,
            XTREAM_NEW_TITLES_LIST_MAX
        ),
        categories: providerCategoriesUnderBox(owner, playlistId, type, [
            ...categories,
        ]),
    };
}

/** The titles the provider took away leave the page; the others as they are now. */
async function dropGone(
    database: IDBDatabase,
    of: NewTitlesOf,
    categories: readonly XtreamCategory[],
    rows: readonly XtreamCachedContentItem[]
): Promise<void> {
    const { playlistId, type, source } = of;
    const kept = await read(database, playlistId, type);
    if (!kept || kept.source !== source) return;
    const place = new Map<number, number>();
    for (const row of kept.rows) {
        const id = cachedContentIdentity(row, type);
        if (!place.has(id)) place.set(id, place.size);
    }
    const placeOf = (row: XtreamCachedContentItem) =>
        place.get(cachedContentIdentity(row, type)) ?? 0;
    const left = rows
        .filter((row) => place.has(cachedContentIdentity(row, type)))
        .sort((one, other) => placeOf(one) - placeOf(other));
    await put(database, of, { source, categories, rows: left });
}

function read(
    database: IDBDatabase,
    playlistId: string,
    type: ProviderRecentType
): Promise<KeptNewTitles | null> {
    return new Promise((resolve) => {
        const transaction = database.transaction(
            PWA_CATALOG_OBJECT_STORE,
            'readonly'
        );
        transaction.onabort = () => resolve(null);
        const request = transaction
            .objectStore(PWA_CATALOG_OBJECT_STORE)
            .get(providerNewTitlesKey(playlistId, type));
        request.onerror = () => resolve(null);
        request.onsuccess = () => {
            const kept = request.result as Partial<KeptNewTitles> | undefined;
            resolve(
                typeof kept?.source === 'string' &&
                    Array.isArray(kept.categories) &&
                    Array.isArray(kept.rows)
                    ? (kept as KeptNewTitles)
                    : null
            );
        };
    });
}

function put(
    database: IDBDatabase,
    { playlistId, type }: NewTitlesOf,
    kept: KeptNewTitles
): Promise<boolean> {
    return new Promise((resolve) => {
        const transaction = database.transaction(
            PWA_CATALOG_OBJECT_STORE,
            'readwrite'
        );
        transaction.oncomplete = () => resolve(true);
        transaction.onerror = () => resolve(false);
        transaction.onabort = () => resolve(false);
        transaction
            .objectStore(PWA_CATALOG_OBJECT_STORE)
            .put(kept, providerNewTitlesKey(playlistId, type));
    });
}
