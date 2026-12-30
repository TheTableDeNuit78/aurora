import {
    createBrowserUserDataStorage,
    writeXtreamUserDataMap,
    XTREAM_USER_DATA_KEYS,
} from '@iptvnator/services';
import { announceActivityChange } from '@iptvnator/services/activity-changes';
import type {
    AuroraCatalogType,
    PlaybackPositionData,
} from '@iptvnator/shared/interfaces';
import {
    LostTitles,
    type NamedTitle,
    type ReplacedTitle,
} from '@iptvnator/shared/interfaces/replaced-titles';
import { readKept } from './provider-catalog-parts';
import type { XtreamCachedContentItem } from './pwa-cached-content';
import {
    cachedContentIdentity,
    deduplicateRecentItems,
    typedCollectionRef,
    type CollectionKey,
} from './pwa-collection-identity';
import { PwaCollectionStorage } from './pwa-collection-storage';
import { providerTitle } from './pwa-content-metadata';
import type { XtreamContentItem } from './xtream-data-source.interface';

/**
 * Idea 126 on the phone app, which has no PC (4.25): his favourite, his
 * history and where he stopped follow a title the provider puts back under
 * another number, by the PC's own rule (`replaced-titles`). They live in the
 * page's storage, under the provider's numbers.
 *
 * Planned before the new lists are written, moved right after: at any moment,
 * his numbers are those of the lists on this phone, which name them.
 */

type Photos = Readonly<Record<string, XtreamContentItem>>;
type Positions = Record<string, PlaybackPositionData[]>;

/** 107,000 rows named in one go would hold the page. */
const ROWS_PER_TURN = 2_000;

/** Also what `provider-account-takeover` reads and writes, as all below. */
export const hisCollections = () =>
    new PwaCollectionStorage(() => new Map(), createBrowserUserDataStorage());

export function hisPositions(): Positions {
    const kept = createBrowserUserDataStorage().getItem(
        XTREAM_USER_DATA_KEYS.playbackPositions
    );
    return kept ? JSON.parse(kept) : {};
}

export function saveHisPositions(positions: Positions): void {
    writeXtreamUserDataMap(
        createBrowserUserDataStorage(),
        XTREAM_USER_DATA_KEYS.playbackPositions,
        positions
    );
}

/** The title a key of his lists names; an old key has only its photo. */
export const collectionRefOf = (
    key: CollectionKey,
    photo: XtreamContentItem | undefined
) =>
    typedCollectionRef(key) ??
    typedCollectionRef({ type: photo?.type, id: photo?.xtream_id });

/** The number a key bears, if it is of this type. */
function numberOf(
    key: CollectionKey,
    type: AuroraCatalogType,
    photo: XtreamContentItem | undefined
): number | undefined {
    const ref = collectionRefOf(key, photo);
    return ref?.type === type ? ref.id : undefined;
}

/** The number of the title a position is about: the film's, or the series'. */
function positionNumber(
    position: PlaybackPositionData,
    type: AuroraCatalogType
): number | undefined {
    if (position.contentType === 'vod')
        return type === 'movie' ? position.contentXtreamId : undefined;
    return type === 'series' ? position.seriesXtreamId : undefined;
}

/** One whose number names another film already keeps its own way back. */
export const inConflict = (photo: XtreamContentItem | undefined): boolean =>
    photo?.catalog_missing_reason === 'identity_conflict';

/** The numbers he has something on, and the name of each photo, or ''. */
function hisTitles(
    playlistId: string,
    type: AuroraCatalogType
): Map<number, { readonly title: string }> {
    const collections = hisCollections();
    const photos: Photos =
        collections.getCollectionItemsFromStorage()[playlistId] ?? {};
    const titles = new Map<number, { readonly title: string }>();
    const add = (id: number | undefined, photo?: XtreamContentItem) => {
        if (id !== undefined && !titles.get(id)?.title)
            titles.set(id, { title: String(photo?.title ?? '') });
    };
    const favorites = collections.getFavoritesFromStorage()[playlistId] ?? [];
    for (const key of favorites) {
        const photo = photos[key];
        if (!inConflict(photo)) add(numberOf(key, type, photo), photo);
    }
    const watched = collections.getRecentItemsFromStorage()[playlistId] ?? [];
    for (const { id, collectionItem } of watched) {
        const photo = collectionItem ?? photos[id];
        add(numberOf(id, type, photo), photo);
    }
    for (const position of hisPositions()[playlistId] ?? [])
        add(positionNumber(position, type));
    return titles;
}

/** The rows a provider gives, named, each part its own task. */
async function namedInTurns(
    rows: readonly XtreamCachedContentItem[],
    type: AuroraCatalogType,
    take: (named: readonly NamedTitle[]) => void
): Promise<void> {
    for (let from = 0; from < rows.length; from += ROWS_PER_TURN) {
        if (from > 0) await new Promise((resolve) => setTimeout(resolve));
        take(
            rows.slice(from, from + ROWS_PER_TURN).map((row) => ({
                xtreamId: cachedContentIdentity(row, type),
                // A film named « 1917 » may come as a number.
                title: String(providerTitle(row)),
            }))
        );
    }
}

/**
 * His titles the provider's new `rows` have under another number. Most days
 * none is lost, and only their numbers were looked for. Else the lists still
 * on this phone say what each was called: a photo may be older than they are.
 */
export async function planReplacedTitles(
    database: IDBDatabase,
    playlistId: string,
    type: AuroraCatalogType,
    source: string,
    rows: readonly XtreamCachedContentItem[]
): Promise<readonly ReplacedTitle[]> {
    const his = hisTitles(playlistId, type);
    if (his.size === 0) return [];
    const now: NamedTitle[] = [];
    await namedInTurns(rows, type, (named) => {
        for (const row of named) if (his.has(row.xtreamId)) now.push(row);
    });
    if (new LostTitles(type, his, now).size === 0) return [];

    const listedBefore = async (
        wanted: { has(xtreamId: number): boolean },
        take: (row: NamedTitle) => void
    ) =>
        readKept(database, playlistId, type, source, (kept) => {
            for (const { xtream_id, title } of kept)
                if (wanted.has(xtream_id))
                    take({ xtreamId: xtream_id, title: String(title) });
        });
    await listedBefore(his, ({ xtreamId, title }) =>
        his.set(xtreamId, { title })
    );
    const lost = new LostTitles(type, his, now);
    if (!lost.searched) return [];
    await namedInTurns(rows, type, (named) => lost.look(named));
    const alone = lost.alone();
    if (alone.size === 0) return [];
    const before: NamedTitle[] = [];
    await listedBefore(alone, (row) => before.push(row));
    return lost.settle(before).replaced;
}

/** His photo of a title, under its new number: the new lists do hold it. */
function renumbered(photo: XtreamContentItem, id: number): XtreamContentItem {
    const moved: XtreamContentItem & { series_id?: number } = {
        ...photo,
        id,
        xtream_id: id,
        catalog_status: undefined,
        catalog_missing_reason: undefined,
    };
    if (moved.stream_id !== undefined) moved.stream_id = id;
    if (moved.series_id !== undefined) moved.series_id = id;
    return moved;
}

/** Two on the same title: where he stopped last. */
export function latestPositions(
    positions: readonly PlaybackPositionData[]
): PlaybackPositionData[] {
    const latest = new Map<string, PlaybackPositionData>();
    const at = ({ updatedAt }: PlaybackPositionData) =>
        Date.parse(updatedAt ?? '') || 0;
    for (const position of positions) {
        const key = `${position.contentType}:${position.contentXtreamId}`;
        const other = latest.get(key);
        if (!other || at(position) > at(other)) latest.set(key, position);
    }
    return [...latest.values()];
}

/** All of `write` in his storage, or nothing. `false`: nothing. */
export function allOrNothing(write: () => void): boolean {
    const storage = createBrowserUserDataStorage();
    const before = new Map<string, string | null>();
    try {
        for (const key of Object.values(XTREAM_USER_DATA_KEYS))
            before.set(key, storage.getItem(key));
        write();
        return true;
    } catch {
        // No room: as he had it.
        for (const [key, text] of before)
            if (text === null) storage.removeItem(key);
            else storage.setItem(key, text);
        return false;
    }
}

/**
 * Once the new lists are written: everything goes on under the new numbers,
 * all or nothing, from what is stored at this instant. Each is renamed at the
 * same time as the others: a provider that numbers its whole catalog again
 * gives one title the number another one had. `false`: nothing moved.
 */
export function followReplacedTitles(
    playlistId: string,
    type: AuroraCatalogType,
    replaced: readonly ReplacedTitle[]
): boolean {
    if (replaced.length === 0) return false;
    return allOrNothing(() => {
        const to = new Map(replaced.map((title) => [title.from, title.to]));
        moveCollections(playlistId, type, to);
        movePositions(playlistId, type, to);
    });
}

function moveCollections(
    playlistId: string,
    type: AuroraCatalogType,
    to: ReadonlyMap<number, number>
): void {
    const collections = hisCollections();
    const allPhotos = collections.getCollectionItemsFromStorage();
    const photos: Photos = allPhotos[playlistId] ?? {};
    const next = (key: CollectionKey, photo: XtreamContentItem | undefined) => {
        const id = numberOf(key, type, photo);
        return id === undefined ? undefined : to.get(id);
    };

    const favorites = collections.getFavoritesFromStorage();
    if (favorites[playlistId])
        collections.saveFavoritesToStorage({
            ...favorites,
            // Each keeps its place in his list.
            [playlistId]: [
                ...new Set(
                    favorites[playlistId].map((key) => {
                        const id = inConflict(photos[key])
                            ? undefined
                            : next(key, photos[key]);
                        return id === undefined ? key : `${type}:${id}`;
                    })
                ),
            ],
        });

    const watched = collections.getRecentItemsFromStorage();
    if (watched[playlistId])
        collections.saveRecentItemsToStorage({
            ...watched,
            [playlistId]: deduplicateRecentItems(
                watched[playlistId].map((entry) => {
                    const { collectionItem } = entry;
                    const id = next(
                        entry.id,
                        collectionItem ?? photos[entry.id]
                    );
                    if (id === undefined) return entry;
                    return {
                        ...entry,
                        id: `${type}:${id}`,
                        ...(collectionItem && {
                            collectionItem: renumbered(collectionItem, id),
                        }),
                    };
                })
            ),
        });

    const kept: Record<string, XtreamContentItem> = {};
    const moved: Record<string, XtreamContentItem> = {};
    for (const [key, photo] of Object.entries(photos)) {
        const id = inConflict(photo) ? undefined : next(key, photo);
        if (id === undefined) kept[key] = photo;
        else moved[`${type}:${id}`] = renumbered(photo, id);
    }
    collections.saveCollectionItemsToStorage({
        ...allPhotos,
        // Last: the number is this title's now, whatever it showed before.
        [playlistId]: { ...kept, ...moved },
    });
}

function movePositions(
    playlistId: string,
    type: AuroraCatalogType,
    to: ReadonlyMap<number, number>
): void {
    const all = hisPositions();
    if (!all[playlistId]) return;
    const moved = all[playlistId].map((position): PlaybackPositionData => {
        const id = to.get(positionNumber(position, type) ?? -1);
        if (id === undefined) return position;
        return {
            ...position,
            // It names the old number too; the next one saved says its own.
            activityIdentity: undefined,
            // An episode keeps its number until its series' sheet says it.
            ...(type === 'movie'
                ? { contentXtreamId: id }
                : { seriesXtreamId: id }),
        };
    });
    saveHisPositions({ ...all, [playlistId]: latestPositions(moved) });
}

/** The open screens read his lists again. */
export function announceReplacedTitles(): void {
    window.dispatchEvent(new Event('iptvnator-favorites-changed'));
    announceActivityChange();
}
