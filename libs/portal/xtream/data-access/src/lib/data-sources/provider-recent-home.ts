import { PlaylistsService, SettingsStore } from '@iptvnator/services';
import {
    AURORA_RECENT_LIMIT,
    heavyWaits,
    normalizeXtreamContentTypes,
    type AuroraRecentLists,
    type AuroraRecentRow,
} from '@iptvnator/shared/interfaces';
import { firstValueFrom } from 'rxjs';
import { isAged } from './provider-catalog-due';
import { credentialsOf } from './provider-catalog-head';
import {
    followProviderLists,
    sourceOf,
    type ProviderListsOwner,
} from './provider-catalog-kept';
import { untouched } from './provider-catalog-quiet';
import { providerCategoryChoices } from './provider-category-choices';
import {
    PROVIDER_RECENT_TYPES,
    keepProviderRecent,
    readProviderRecent,
    type ProviderRecentType,
} from './provider-recent';
import type { PwaCatalogStore } from './pwa-catalog-cache';
import type { PwaXtreamDataSource } from './pwa-xtream-data-source';
import type { XtreamPlaylistData } from './xtream-data-source.interface';

/**
 * The phone app's Home, without a PC to ask (3.42): the newest titles kept
 * from the provider's lists (`provider-recent`), at once. An account that has
 * none yet has them asked behind, and those it has are asked again as often as
 * he chose (4.43) — the Home may be the only screen of the day —, then the
 * Home reads again. A category he hides leaves at once, and its place is
 * filled the same way (4.5).
 */
export type ProviderRecentOwner = ProviderListsOwner &
    Pick<PwaXtreamDataSource, 'getContent'>;

interface WantedLists {
    readonly playlist: XtreamPlaylistData;
    readonly type: ProviderRecentType;
}

/**
 * Asked once a page, whatever the answer: the next page tries again; and once
 * more when he hides or shows a category: under which choice, by list.
 */
const asked = new WeakMap<ProviderRecentOwner, Map<string, string>>();

/** What each of this phone's Xtream accounts may list. */
async function homeLists(owner: ProviderRecentOwner): Promise<WantedLists[]> {
    const accounts = await firstValueFrom(
        owner.injector.get(PlaylistsService).getAllPlaylists()
    );
    const lists: WantedLists[] = [];
    for (const { _id, serverUrl, xtreamContentTypes } of accounts) {
        const playlist = serverUrl ? await owner.getPlaylist(_id) : null;
        if (!playlist) continue;
        const chosen = normalizeXtreamContentTypes(xtreamContentTypes);
        for (const type of PROVIDER_RECENT_TYPES)
            if (chosen.includes(type)) lists.push({ playlist, type });
    }
    return lists;
}

const newest = (rows: readonly AuroraRecentRow[]): AuroraRecentRow[] =>
    [...rows]
        .sort(
            (left, right) =>
                Number(right['added_at']) - Number(left['added_at'])
        )
        .slice(0, AURORA_RECENT_LIMIT);

/** `french`: as this device's « Show French content only » says. */
export async function providerRecentlyAdded(
    owner: ProviderRecentOwner,
    store: PwaCatalogStore,
    french: boolean
): Promise<AuroraRecentLists | null> {
    const database = await store.open?.();
    if (!database) return null;
    const rows: Record<ProviderRecentType, AuroraRecentRow[]> = {
        movie: [],
        series: [],
    };
    const wanted: WantedLists[] = [];
    const drawn: (WantedLists & { savedAt: number })[] = [];
    for (const list of await homeLists(owner)) {
        const { playlist, type } = list;
        const kept = await readProviderRecent(database, playlist.id, type);
        const his = kept?.source === sourceOf(playlist) ? kept : null;
        const choices = providerCategoryChoices(playlist.id, type);
        if (!his || (his.choices ?? '') !== choices.key) wanted.push(list);
        else drawn.push({ ...list, savedAt: his.savedAt });
        for (const row of (french ? his?.french : his?.all) ?? [])
            if (!choices.hidden.has(Number(row['category_id'])))
                rows[type].push({
                    ...row,
                    playlist_name: playlist.title || playlist.name,
                });
    }
    if (wanted.length > 0) void askBehind(owner, database, wanted);
    void followBehind(owner, store, database, drawn).catch(() => undefined);
    return { movies: newest(rows.movie), series: newest(rows.series) };
}

/**
 * Asked again when their time comes, by what keeps them. No room for them on
 * this phone: these few rows alone say when they came.
 */
async function followBehind(
    owner: ProviderRecentOwner,
    store: PwaCatalogStore,
    database: IDBDatabase,
    drawn: readonly (WantedLists & { savedAt: number })[]
): Promise<void> {
    const settings = owner.injector.get(SettingsStore);
    const unkept: WantedLists[] = [];
    for (const list of drawn) {
        const { playlist, type, savedAt } = list;
        if (await followProviderLists(owner, store, playlist.id, type))
            continue;
        if (isAged(settings, savedAt)) unkept.push(list);
    }
    await askBehind(owner, database, unkept);
}

/**
 * Once nothing plays and no finger is on the page; never on his mobile data
 * unless he allowed it, 40 MB of films for a Home he only crosses. A failure
 * says nothing.
 */
async function askBehind(
    owner: ProviderRecentOwner,
    database: IDBDatabase,
    wanted: readonly WantedLists[]
): Promise<void> {
    const tried = asked.get(owner) ?? new Map<string, string>();
    asked.set(owner, tried);
    for (const { playlist, type } of wanted) {
        const { key: choices } = providerCategoryChoices(playlist.id, type);
        const list = `${playlist.id}:${type}`;
        if (tried.get(list) === choices || heavyWaits()) continue;
        tried.set(list, choices);
        try {
            await untouched(owner.catalogReloadGate);
            // The Wi-Fi may have gone during a whole film: asked once back.
            if (heavyWaits()) {
                tried.delete(list);
                continue;
            }
            await drawFromLists(owner, database, playlist, type);
        } catch {
            // The rows he has stay; the next page asks again.
        }
    }
}

/**
 * The session's lists, those kept on this phone, or the provider's: of age,
 * they are asked again by what keeps them, and drawn again there.
 */
async function drawFromLists(
    owner: ProviderRecentOwner,
    database: IDBDatabase,
    playlist: XtreamPlaylistData,
    type: ProviderRecentType
): Promise<void> {
    const credentials = credentialsOf(playlist);
    const categoryType = type === 'movie' ? 'vod' : type;
    await owner.getCategories(playlist.id, credentials, categoryType);
    await owner.getContent(playlist.id, credentials, type);
    const kept = await readProviderRecent(database, playlist.id, type);
    const choices = providerCategoryChoices(playlist.id, type);
    if (
        kept?.source === sourceOf(playlist) &&
        (kept.choices ?? '') === choices.key
    )
        return;
    const rows = owner.contentCache.get(`${playlist.id}-${type}-content`);
    const categories = owner.categoryCache.get(
        `${playlist.id}-${categoryType}-categories`
    );
    if (rows?.length && categories?.length)
        await keepProviderRecent(
            database,
            playlist.id,
            type,
            sourceOf(playlist),
            categories,
            rows
        );
}
