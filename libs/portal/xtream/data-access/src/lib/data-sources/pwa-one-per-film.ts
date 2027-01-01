import {
    filmCopyOf,
    onePerFilmSteps,
    type AuroraCatalogType,
} from '@iptvnator/shared/interfaces';
import { XtreamHiddenTitlesService } from '../services/xtream-hidden-titles.service';
import {
    hiddenTitleKeysOf,
    isTitleHiddenByHand,
} from '../stores/features/with-hidden-titles.feature';
import {
    asHead,
    categoryTypeOf,
    keyOf,
    sourceOf,
} from './provider-catalog-head';
import { providerCategoryChoices } from './provider-category-choices';
import type { XtreamCachedContentItem } from './pwa-cached-content';
import { PWA_CATALOG_OBJECT_STORE } from './pwa-catalog-cache';
import {
    cachedContentIdentity,
    typedCollectionRef,
} from './pwa-collection-identity';
import { SearchTurn } from './pwa-title-search';
import type { PwaXtreamDataSource } from './pwa-xtream-data-source';

/**
 * 4.45: in the phone app, a film the provider lists twice is one result of the
 * search, by the PC's rule (`onePerFilm`, idea 118). Its other copies are in
 * « Autres sources », on its sheet (4.34, `pwa-title-sources`), found in the
 * lists kept on this phone: without them, every copy stays in the results.
 *
 * Loaded with the app's first search, never at startup.
 */

/** What the data source lends. */
type SearchOwner = Pick<
    PwaXtreamDataSource,
    | 'auroraCatalogKit'
    | 'categoryCache'
    | 'collectionStorage'
    | 'getAllPlaybackPositions'
    | 'getPlaylist'
    | 'injector'
>;

/**
 * The PC gives 50 results, the phone every one: « the » finds 23,459 titles.
 * The best ones are compared; further down, a copy left in view costs nothing.
 */
export const FILMS_COMPARED = 2_000;
/** Whether the search's turn is over is read this often: each title is long to read. */
const COMPARED_AT_ONCE = 25;

/** Each row's film, read once: the lists replace their rows, never change them. */
const filmKeys = new WeakMap<XtreamCachedContentItem, string | null>();

function filmKeyOf(
    row: XtreamCachedContentItem,
    categoryName: string | null
): string | null {
    let key = filmKeys.get(row);
    if (key === undefined) {
        key = filmCopyOf(row.title, categoryName)?.key ?? null;
        filmKeys.set(row, key);
    }
    return key;
}

/**
 * `rows`: what a search found in this account, the best first. `turn`: that
 * search's. A touch goes in between, and the next letter stops it.
 */
export async function onePhoneRowPerFilm<T extends XtreamCachedContentItem>(
    owner: SearchOwner,
    playlistId: string,
    rows: T[],
    excludeHidden: boolean,
    turn = new SearchTurn()
): Promise<T[]> {
    if (rows.length < 2) return rows;
    const categoryOf = categoriesOf(owner, playlistId, excludeHidden);
    const compared = new Set<T>();
    for (const row of rows) {
        if (compared.size === FILMS_COMPARED) break;
        if (row.type !== 'movie') continue;
        if (compared.size % COMPARED_AT_ONCE === 0 && turn.isOver())
            await turn.next();
        const category = categoryOf(row);
        if (category) filmKeyOf(row, category.name);
        compared.add(row);
    }
    const merged = async (his: ReadonlyMap<T, number>) => {
        const steps = onePerFilmSteps<T>(
            categoryOf,
            his,
            (row, categoryName) =>
                compared.has(row) ? filmKeyOf(row, categoryName) : null
        )(rows, Infinity, []);
        for (;;) {
            const step = steps.next();
            if (step.done) return step.value;
            if (turn.isOver()) await turn.next();
        }
    };
    const apart = await merged(new Map());
    // Most searches find no copy: nothing more is read for them.
    if (apart.length === rows.length) return rows;
    if (!(await keepsFilms(owner, playlistId))) return rows;
    const his = await hisFilms(owner, playlistId, rows);
    return [...(his.size > 0 ? await merged(his) : apart)];
}

/**
 * A row's category. Hidden, the row never merges: no sheet offers the copies
 * of a category he hid. Nor does a title he hid by hand, while the page leaves
 * those out: it would take the copy he sees away with it. Nor one whose
 * category has no name here: it may be the only one to say its language.
 */
function categoriesOf(
    owner: SearchOwner,
    playlistId: string,
    excludeHidden: boolean
) {
    const byHand = excludeHidden
        ? hiddenTitleKeysOf(
              owner.injector.get(XtreamHiddenTitlesService).titles()
          )
        : null;
    const read = (type: AuroraCatalogType) => ({
        names: new Map(
            (
                owner.categoryCache.get(
                    `${playlistId}-${categoryTypeOf(type)}-categories`
                ) ?? []
            ).map((category): [number, string] => [
                Number(category.category_id),
                category.category_name,
            ])
        ),
        hidden: providerCategoryChoices(playlistId, type).hidden,
    });
    const types = { movie: read('movie'), series: read('series') };
    return (row: XtreamCachedContentItem) => {
        const { names, hidden } =
            types[row.type === 'series' ? 'series' : 'movie'];
        const id = Number(row.category_id);
        const name = names.get(id);
        if (name === undefined) return undefined;
        return {
            name,
            hidden:
                hidden.has(id) ||
                (!!byHand && isTitleHiddenByHand(row, byHand)),
        };
    };
}

/** Whether this account's films are on this phone, where the sheets look. */
async function keepsFilms(
    owner: SearchOwner,
    playlistId: string
): Promise<boolean> {
    const [{ store }, playlist] = await Promise.all([
        owner.auroraCatalogKit(),
        owner.getPlaylist(playlistId),
    ]);
    const database = playlist && (await store.open?.());
    if (!database) return false;
    return new Promise((resolve) => {
        const reading = database
            .transaction(PWA_CATALOG_OBJECT_STORE, 'readonly')
            .objectStore(PWA_CATALOG_OBJECT_STORE)
            .get(keyOf(playlistId, 'movie'));
        reading.onerror = () => resolve(false);
        reading.onsuccess = () =>
            resolve(asHead(reading.result)?.source === sourceOf(playlist));
    });
}

/**
 * The films among `rows` he played, the last one first, then his favorites,
 * the newest first: each row's place, as `readHis` on the PC.
 */
async function hisFilms<T extends XtreamCachedContentItem>(
    owner: SearchOwner,
    playlistId: string,
    rows: readonly T[]
): Promise<ReadonlyMap<T, number>> {
    const positions = await owner.getAllPlaybackPositions(playlistId);
    const { collectionStorage } = owner;
    const recent =
        collectionStorage.getRecentItemsFromStorage()[playlistId] ?? [];
    const favorites =
        collectionStorage.getFavoritesFromStorage()[playlistId] ?? [];
    const filmOf = (key: unknown): number | null => {
        const ref = typedCollectionRef(key);
        return ref?.type === 'movie' ? ref.id : null;
    };
    const at = (date: string | undefined) => Date.parse(date ?? '') || 0;
    const played = [
        ...recent.map(({ id, viewedAt }) => ({
            film: filmOf(id),
            at: at(viewedAt),
        })),
        ...positions
            .filter(({ contentType }) => contentType === 'vod')
            .map(({ contentXtreamId, updatedAt }) => ({
                film: Number(contentXtreamId),
                at: at(updatedAt),
            })),
    ].sort((a, b) => b.at - a.at);

    const places = new Map<number, number>();
    for (const film of [
        ...played.map((one) => one.film),
        ...[...favorites].reverse().map(filmOf),
    ])
        if (film !== null && !places.has(film)) places.set(film, places.size);

    const his = new Map<T, number>();
    for (const row of rows) {
        if (row.type !== 'movie') continue;
        const place = places.get(cachedContentIdentity(row, 'movie'));
        if (place !== undefined) his.set(row, place);
    }
    return his;
}
