import type {
    AccountTakeoverChoice,
    AccountTakeoverPreview,
    AccountTakeoverType,
    PlaybackPositionData,
    XtreamCategory,
} from '@iptvnator/shared/interfaces';
import {
    EPISODE_TO_NUMBER,
    TakeoverMatcher,
    takeoverPairs,
    takeoverPreview,
    type MatchedTitle,
    type TakeoverPair,
    type TakeoverRow,
    type WantedTitle,
} from '@iptvnator/shared/interfaces/account-takeover-match';
import { answerEpisodes } from '@iptvnator/shared/interfaces/replaced-titles';
import { xtreamDetailsAnswerKey } from '../stores/xtream-details-request-guard';
import { XtreamKeptSheets } from '../stores/xtream-kept-sheets';
import { readProviderLists } from './provider-catalog-kept';
import {
    allOrNothing,
    collectionRefOf,
    hisCollections,
    hisPositions,
    inConflict,
    latestPositions,
    saveHisPositions,
} from './provider-replaced-titles';
import type { PwaCatalogStore } from './pwa-catalog-cache';
import {
    deduplicateRecentItems,
    type StoredRecentItem,
} from './pwa-collection-identity';
import type { PwaXtreamDataSource } from './pwa-xtream-data-source';
import {
    XTREAM_CONTENT_TYPES,
    type XtreamContentItem,
} from './xtream-data-source.interface';

/**
 * Idea 159 on the phone app, which has no PC (4.69): what he has on one
 * account goes on on another one, by the PC's own rule
 * (`account-takeover-match`). His things live in the page's storage, the new
 * account's titles in the lists kept on this phone. The account he leaves is
 * only read; played twice, it changes nothing more; what he already did on
 * the new one is never undone.
 */
type Owner = Pick<PwaXtreamDataSource, 'getPlaylist' | 'injector'>;

interface HisTitle extends WantedTitle {
    readonly posterUrl: string | null;
    readonly photo?: XtreamContentItem;
    readonly favorite: boolean;
    readonly viewed?: StoredRecentItem;
    readonly positions: readonly PlaybackPositionData[];
}

interface PhoneRow extends TakeoverRow {
    readonly item: XtreamContentItem;
}

type Pair = TakeoverPair<HisTitle, PhoneRow>;

/** As many as the phone keeps (`pwa-recent-write`). */
const HISTORY_KEPT = 50;

const keyOf = (type: string, xtreamId: number) => `${type}:${xtreamId}`;
const tmdbOf = (item: XtreamContentItem | undefined) =>
    Number(item?.tmdb_id) || null;

interface Things {
    readonly type: AccountTakeoverType;
    readonly xtreamId: number;
    photo?: XtreamContentItem;
    favorite: boolean;
    viewed?: StoredRecentItem;
    readonly positions: PlaybackPositionData[];
}

/** What he has on this account, by title, before each has a name. */
function hisThings(playlistId: string): Map<string, Things> {
    const things = new Map<string, Things>();
    const of = (type: AccountTakeoverType, xtreamId: number): Things => {
        const key = keyOf(type, xtreamId);
        const known = things.get(key);
        if (known) return known;
        const one: Things = { type, xtreamId, favorite: false, positions: [] };
        things.set(key, one);
        return one;
    };

    const collections = hisCollections();
    const photos =
        collections.getCollectionItemsFromStorage()[playlistId] ?? {};
    for (const key of collections.getFavoritesFromStorage()[playlistId] ?? []) {
        const ref = collectionRefOf(key, photos[key]);
        if (!ref) continue;
        const one = of(ref.type, ref.id);
        one.favorite = true;
        one.photo = photos[key];
    }
    for (const entry of deduplicateRecentItems(
        collections.getRecentItemsFromStorage()[playlistId] ?? []
    )) {
        const photo = entry.collectionItem ?? photos[entry.id];
        const ref = collectionRefOf(entry.id, photo);
        if (!ref) continue;
        const one = of(ref.type, ref.id);
        one.viewed = entry;
        one.photo ??= photo;
    }
    for (const position of hisPositions()[playlistId] ?? []) {
        const film = position.contentType === 'vod';
        const xtreamId = film
            ? position.contentXtreamId
            : position.seriesXtreamId;
        if (xtreamId)
            of(film ? 'movie' : 'series', xtreamId).positions.push(position);
    }
    return things;
}

/** Everything he has on this account; one without a name is left. */
async function hisTitles(
    owner: Owner,
    store: PwaCatalogStore,
    playlistId: string
): Promise<HisTitle[]> {
    const things = hisThings(playlistId);
    const listed = new Map<string, XtreamContentItem>();
    // Its lists may be gone from this phone: his photos name most of them.
    for (const type of new Set([...things.values()].map((one) => one.type)))
        await readProviderLists(owner, store, playlistId, type, (rows) => {
            for (const row of rows) {
                const key = keyOf(type, row.xtream_id);
                if (things.has(key)) listed.set(key, row);
            }
        });
    const titles: HisTitle[] = [];
    for (const [key, one] of things) {
        const { type, xtreamId, photo, favorite } = one;
        const row = listed.get(key);
        const conflict = inConflict(photo);
        // A favourite keeps the name he chose, whatever its number names now;
        // so does what he watched, once its number names another title.
        const named = favorite || conflict ? (photo ?? row) : (row ?? photo);
        const title = String(named?.title ?? '').trim();
        if (!title) continue;
        // His favourite's number names another title too: whose watch it is,
        // nobody knows.
        const doubled = favorite && conflict;
        titles.push({
            type,
            xtreamId,
            title,
            posterUrl: named?.poster_url || null,
            tmdbId: tmdbOf(named) ?? (conflict ? null : tmdbOf(row)),
            photo,
            favorite,
            viewed: doubled ? undefined : one.viewed,
            positions: doubled ? [] : one.positions,
        });
    }
    return titles;
}

async function matchTitles(
    owner: Owner,
    store: PwaCatalogStore,
    from: string,
    to: string
): Promise<MatchedTitle<HisTitle, PhoneRow>[]> {
    if (from === to) return [];
    const titles = await hisTitles(owner, store, from);
    const matcher = new TakeoverMatcher<PhoneRow>(titles);
    for (const type of XTREAM_CONTENT_TYPES) {
        if (!titles.some((title) => title.type === type)) continue;
        let named: readonly XtreamCategory[] | undefined;
        let names = new Map<string, string>();
        const kept = await readProviderLists(
            owner,
            store,
            to,
            type,
            (rows, categories) => {
                if (categories !== named) {
                    named = categories;
                    names = new Map(
                        categories.map(({ category_id, category_name }) => [
                            String(category_id),
                            category_name,
                        ])
                    );
                }
                for (const item of rows)
                    matcher.add({
                        type,
                        xtreamId: item.xtream_id,
                        title: String(item.title ?? ''),
                        posterUrl: item.poster_url || null,
                        tmdbId: tmdbOf(item),
                        category: names.get(String(item.category_id)) ?? '',
                        item,
                    });
            }
        );
        // Never « not found »: nothing was looked through.
        if (!kept) throw new Error('This account has no lists on this phone');
    }
    return titles.map((mine) => ({ mine, match: matcher.match(mine) }));
}

/** What would go on, what he must choose, what the new account lacks. */
export async function previewPhoneTakeover(
    owner: Owner,
    store: PwaCatalogStore,
    from: string,
    to: string
): Promise<AccountTakeoverPreview> {
    return takeoverPreview(await matchTitles(owner, store, from, to));
}

/** The sure ones, found again here, and those he chose: all or nothing. */
export async function applyPhoneTakeover(
    owner: Owner,
    store: PwaCatalogStore,
    from: string,
    to: string,
    choices: readonly AccountTakeoverChoice[]
): Promise<void> {
    const pairs = takeoverPairs(
        await matchTitles(owner, store, from, to),
        choices
    );
    const written = allOrNothing(() => {
        takeCollections(to, pairs);
        takePositions(owner, to, pairs);
    });
    if (!written) throw new Error('No room on this phone');
}

function takeCollections(to: string, pairs: readonly Pair[]): void {
    const collections = hisCollections();
    const allPhotos = collections.getCollectionItemsFromStorage();
    const photos = { ...allPhotos[to] };
    const favorites = collections.getFavoritesFromStorage();
    const theirs = favorites[to] ?? [];
    const held = new Set(
        theirs.map((key) => {
            const ref = collectionRefOf(key, photos[key]);
            return ref ? keyOf(ref.type, ref.id) : String(key);
        })
    );
    const taken: string[] = [];
    const viewed: StoredRecentItem[] = [];
    for (const { mine, row } of pairs) {
        const key = keyOf(row.type, row.xtreamId);
        if (mine.favorite && !held.has(key)) {
            held.add(key);
            taken.push(key);
            // Under the new account's name and poster, at his own date.
            photos[key] = {
                ...row.item,
                added_at: mine.photo?.added_at ?? row.item.added_at,
                position: mine.photo?.position ?? row.item.position,
            };
        }
        if (mine.viewed)
            viewed.push({
                id: key,
                viewedAt: mine.viewed.viewedAt,
                collectionItem: row.item,
            });
    }
    if (taken.length > 0) {
        collections.saveCollectionItemsToStorage({
            ...allPhotos,
            [to]: photos,
        });
        collections.saveFavoritesToStorage({
            ...favorites,
            [to]: [...theirs, ...taken],
        });
    }
    if (viewed.length === 0) return;
    const watched = collections.getRecentItemsFromStorage();
    collections.saveRecentItemsToStorage({
        ...watched,
        // Two on the same title: the last time.
        [to]: deduplicateRecentItems([...(watched[to] ?? []), ...viewed])
            .sort((a, b) => Date.parse(b.viewedAt) - Date.parse(a.viewedAt))
            .slice(0, HISTORY_KEPT),
    });
}

/**
 * The lists do not name a series' episodes: each waits under a number no
 * provider gives, with its season and its own, until the sheet says the real
 * one (`PwaPlaybackPositions.renumberEpisodes`). One opened since the app
 * started says it now: the same answer is not told again before a restart.
 */
function takePositions(owner: Owner, to: string, pairs: readonly Pair[]): void {
    const all = hisPositions();
    const theirs = all[to] ?? [];
    const rank = (position: PlaybackPositionData) =>
        `${position.seriesXtreamId}:${position.seasonNumber}:${position.episodeNumber}`;
    const numbers = new Map<string, number>();
    for (const position of theirs)
        if (position.contentType === 'episode')
            numbers.set(rank(position), position.contentXtreamId);
    const taken: PlaybackPositionData[] = [];
    for (const { mine, row } of pairs) {
        const sheet =
            mine.type === 'series' && mine.positions.length > 0
                ? openedSheet(owner, to, row.xtreamId)
                : undefined;
        for (const position of mine.positions) {
            const moved: PlaybackPositionData = {
                ...position,
                playlistId: to,
                // It names the other account's number; the next one saved says
                // its own.
                activityIdentity: undefined,
                contentXtreamId: row.xtreamId,
            };
            if (mine.type === 'series') {
                const { seasonNumber, episodeNumber } = position;
                // Without them, nothing would ever say which episode it is.
                if (seasonNumber == null || episodeNumber == null) continue;
                moved.seriesXtreamId = row.xtreamId;
                moved.contentXtreamId =
                    numbers.get(rank(moved)) ??
                    sheet?.get(`${seasonNumber}:${episodeNumber}`) ??
                    EPISODE_TO_NUMBER + position.contentXtreamId;
            }
            taken.push(moved);
        }
    }
    // On the same title: where he stopped last, theirs when the dates are equal.
    if (taken.length > 0)
        saveHisPositions({
            ...all,
            [to]: latestPositions([...theirs, ...taken]),
        });
}

/** The episodes of a series' sheet this session holds, by season and number. */
function openedSheet(
    { injector }: Owner,
    playlistId: string,
    seriesXtreamId: number
): ReadonlyMap<string, number | null> | undefined {
    const answer = injector
        .get(XtreamKeptSheets)
        .answers.peek(
            xtreamDetailsAnswerKey('series', playlistId, seriesXtreamId)
        );
    return answer === undefined ? undefined : answerEpisodes(answer).byNumber;
}
