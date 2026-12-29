import { computed, untracked } from '@angular/core';
import {
    cardTitleTranslation,
    channelNameWithoutFrames,
    createFoldedTextFilter,
    duplicateTitleKey,
    FoldedTextSource,
    mergeDuplicateTitles,
    searchedTitleText,
    titleLanguageLabel,
} from '@iptvnator/shared/interfaces';
import { groupLiveTwins } from '../../live-twin-channels.util';
import { ContentType } from '../../xtream-state';
import {
    CATALOG_INITIAL_WINDOW,
    ParentSelectionStoreLike,
    SelectionState,
    XtreamCategorySortMode,
    XtreamLiveSortMode,
    XtreamMergeDuplicates,
    XtreamSelectionCategory,
    XtreamSelectionItem,
} from './with-selection.models';
const COLLATOR = new Intl.Collator(undefined, {
    numeric: true,
    sensitivity: 'base',
});
const parseRatingValue = (value: unknown): number | null => {
    if (typeof value === 'number') {
        return Number.isFinite(value) ? value : null;
    }
    if (typeof value === 'string') {
        const parsed = Number.parseFloat(value.trim());
        return Number.isFinite(parsed) ? parsed : null;
    }
    return null;
};

/**
 * Numeric IMDb-style rating used for sorting. Mirrors the grid badge
 * (prefers `rating_imdb`, falls back to the generic `rating`), checking the
 * stream-list shape first and the nested `info` object as a fallback. Returns
 * null when no parseable rating exists.
 */
export const getNumericRating = (item: XtreamSelectionItem): number | null => {
    const info =
        item.info && !Array.isArray(item.info)
            ? (item.info as Record<string, unknown>)
            : null;
    const record = item as Record<string, unknown>;
    for (const field of ['rating_imdb', 'rating'] as const) {
        const direct = parseRatingValue(record[field]);
        if (direct !== null) {
            return direct;
        }
        const nested = info ? parseRatingValue(info[field]) : null;
        if (nested !== null) {
            return nested;
        }
    }
    return null;
};

const getItemDate = (
    item: XtreamSelectionItem,
    categoryType: ContentType
): number => {
    const value =
        categoryType === 'series'
            ? (item.last_modified ?? item.added)
            : item.added;
    return parseInt(value ?? '', 10) || 0;
};

/**
 * C337 a (Hugo, 4 Dec 2026 at 00:21: « Code, puis nom montré »): a film or a
 * series ranks by the name its card shows — TMDB's French one, once the pass
 * found it — behind the provider's language code as written (« FR - »,
 * « |FR| »), so the languages stay grouped: « FR - Battle of Oslo (2025) »
 * shown « La Bataille d'Oslo » goes with the L. A title without a code ranks
 * by its TMDB name alone; a title TMDB did not rename, by itself, as before.
 */
export const nameSortKey = (title: string): string => {
    const shown = cardTitleTranslation(title);
    if (!shown) return title;
    const label = titleLanguageLabel(title);
    if (label.language === null) return shown;
    // The name, trimmed, ends the title but for blanks: its last occurrence.
    return title.slice(0, title.lastIndexOf(label.name)) + shown;
};

interface SortRow {
    readonly item: XtreamSelectionItem;
    readonly title: string;
    readonly key: string;
    readonly rating: number | null;
}

/**
 * Each item's key, once per sort (106,686 films at Hugo's), never in the
 * comparator. Untracked: the translator reads the names the TMDB pass learns
 * packet by packet; the store sorts again at `TmdbCardNamesTick` only (C338
 * a), so no grid moves under the eyes with each packet.
 */
const sortRows = (
    items: readonly XtreamSelectionItem[],
    withRating: boolean
): SortRow[] =>
    untracked(() =>
        items.map((item) => {
            const title = item.title ?? item.name ?? '';
            return {
                item,
                title,
                key: nameSortKey(title),
                rating: withRating ? getNumericRating(item) : null,
            };
        })
    );

/**
 * By the name shown; two equal names by the provider's title, whatever their
 * order. Titles the collator finds equal keep their order, as before.
 */
const byShownName = (a: SortRow, b: SortRow): number =>
    COLLATOR.compare(a.key, b.key) || COLLATOR.compare(a.title, b.title);

const byRating =
    (descending: boolean) =>
    (a: SortRow, b: SortRow): number => {
        // Unrated items always sink to the bottom, regardless of direction.
        if (a.rating === null || b.rating === null) {
            if (a.rating !== b.rating) {
                return a.rating === null ? 1 : -1;
            }
        } else if (a.rating !== b.rating) {
            return descending ? b.rating - a.rating : a.rating - b.rating;
        }
        // Equal ratings (or both unrated): by the name shown.
        return byShownName(a, b);
    };

/**
 * Whether a sort reads the names the cards show (by name, by rating): a sort
 * by date never does, so `TmdbCardNamesTick` never sorts it again (C338 a).
 */
export const readsShownNames = (sortMode: XtreamCategorySortMode): boolean =>
    sortMode !== 'date-desc' && sortMode !== 'date-asc';

export const sortByMode = (
    items: XtreamSelectionItem[],
    sortMode: XtreamCategorySortMode,
    categoryType: ContentType
): XtreamSelectionItem[] => {
    if (!readsShownNames(sortMode)) {
        return [...items].sort((a, b) =>
            sortMode === 'date-desc'
                ? getItemDate(b, categoryType) - getItemDate(a, categoryType)
                : getItemDate(a, categoryType) - getItemDate(b, categoryType)
        );
    }
    const byRatingMode =
        sortMode === 'rating-desc' || sortMode === 'rating-asc';
    const rows = sortRows(items, byRatingMode);
    if (byRatingMode) {
        rows.sort(byRating(sortMode === 'rating-desc'));
    } else {
        const direction = sortMode === 'name-asc' ? 1 : -1;
        rows.sort((a, b) => direction * byShownName(a, b));
    }
    return rows.map((row) => row.item);
};

/** The rows of one platform (idea 65), in its own order. */
export const inPlatformOrder = (
    items: readonly XtreamSelectionItem[],
    ranks: ReadonlyMap<number, number>
): XtreamSelectionItem[] => {
    const rankOf = (item: XtreamSelectionItem) =>
        ranks.get(Number(item.xtream_id));
    return items
        .filter((item) => rankOf(item) !== undefined)
        .sort((a, b) => (rankOf(a) ?? 0) - (rankOf(b) ?? 0));
};

/**
 * Idea 65: the titles of one platform, or every title. Another platform
 * starts from its first rows; more titles of the same one keep the window.
 */
export const toPlatform =
    (filter: SelectionState['platformFilter']) =>
    (state: SelectionState): Partial<SelectionState> => ({
        platformFilter: filter,
        ...(state.platformFilter?.key === filter?.key
            ? {}
            : { visibleCount: CATALOG_INITIAL_WINDOW }),
    });

/**
 * Direct's one sort (C64 A): the provider's order as the base keeps it (the
 * old « Numéro de chaîne »), untouched; or by name, with the channel list's
 * collator — the grid and the list agree row for row. The name is the one
 * the tile writes, frames off (idea 7): « - NO EVENT - | … » files under N,
 * not ahead of A. Each name is read once, not at each comparison.
 */
export const sortLiveByMode = (
    items: XtreamSelectionItem[],
    mode: XtreamLiveSortMode
): XtreamSelectionItem[] => {
    if (mode === 'server') return items;
    const direction = mode === 'name-asc' ? 1 : -1;
    return items
        .map((item) => ({
            item,
            name: channelNameWithoutFrames(item.title || item.name || ''),
        }))
        .sort((a, b) => direction * COLLATOR.compare(a.name, b.name))
        .map(({ item }) => item);
};

/** The parent store's streams of one content type (from withContent). */
export const streamsOfType = (
    store: ParentSelectionStoreLike,
    type: ContentType
): XtreamSelectionItem[] =>
    (type === 'live'
        ? store.liveStreams?.()
        : type === 'vod'
          ? store.vodStreams?.()
          : store.serialStreams?.()) || [];

/** The parent store's categories of one content type (from withContent). */
export const categoriesOfType = (
    store: ParentSelectionStoreLike,
    type: ContentType
): XtreamSelectionCategory[] =>
    (type === 'live'
        ? store.liveCategories?.()
        : type === 'vod'
          ? store.vodCategories?.()
          : store.serialCategories?.()) || [];

/** The parent store's category of this id, whatever its content type. */
export const categoryById = (
    store: ParentSelectionStoreLike,
    categoryId: number
): XtreamSelectionCategory | undefined =>
    [
        ...categoriesOfType(store, 'vod'),
        ...categoriesOfType(store, 'live'),
        ...categoriesOfType(store, 'series'),
    ].find(
        (category) =>
            category.id === categoryId ||
            category.category_id === String(categoryId)
    );

/**
 * The streams of one type whose category is visible. API-backed data sources
 * do not support category visibility: they keep every stream, those with a
 * missing or unknown category ID too.
 */
export const visibleStreamsOfType = (
    store: ParentSelectionStoreLike,
    type: ContentType,
    withCategoryVisibility: boolean
): XtreamSelectionItem[] => {
    const content = streamsOfType(store, type);
    if (!withCategoryVisibility) {
        return content;
    }
    const visibleCategoryIds = new Set(
        categoriesOfType(store, type)
            .filter((category) => !category.hidden)
            .map((category) => Number(category.category_id ?? category.id))
    );
    return content.filter((item) =>
        visibleCategoryIds.has(Number(item.category_id))
    );
};

/**
 * One list a type, kept until its titles or its categories change
 * (5-FILMS-F3): each sort and each category opened went through the whole
 * account again, and the showcase tells a changed catalogue by its array.
 */
export const keptByType = (
    listOf: (type: ContentType) => XtreamSelectionItem[]
): ((type: ContentType) => XtreamSelectionItem[]) => {
    const kept = {
        live: computed(() => listOf('live')),
        vod: computed(() => listOf('vod')),
        series: computed(() => listOf('series')),
    };
    return (type) => kept[type]();
};

const titleOf = (item: XtreamSelectionItem): string =>
    (item.title ?? item.name ?? '').toString();

/**
 * The grids' and Direct's search, through `foldSearchText` (no accents, no
 * apostrophes), each list folded once (3R-FILTRES-PLI-LENTEUR-F5): the list
 * handed in must stay the same array from one letter to the next — a
 * `computed`'s value (`with-selection.feature`). A channel answers to its
 * name; a film or a series to the name its card shows too, so a list folded
 * before TMDB named a card must be handed in as a new array.
 */
const channelSearch = createFoldedTextFilter<XtreamSelectionItem>(titleOf);
const shownTitleSearch = createFoldedTextFilter<XtreamSelectionItem>((item) =>
    searchedTitleText(titleOf(item))
);
const searchOf = (type: ContentType) =>
    type === 'live' ? channelSearch : shownTitleSearch;

/** Untracked, as `sortRows`: no grid moves with each packet of names. */
export const filterBySearchTerm = (
    items: XtreamSelectionItem[],
    searchTerm: string,
    type: ContentType
): XtreamSelectionItem[] =>
    untracked(() => searchOf(type)(items, searchTerm)) as XtreamSelectionItem[];

/**
 * Folds a list ahead, while the page is idle, for its first letter: the list,
 * or how to read it then (a `computed`, worked out only once idle).
 */
export const prepareSearchOf = (
    source: FoldedTextSource<XtreamSelectionItem>,
    type: ContentType
): void => searchOf(type).prepare(source);

/** Each row's `duplicateTitleKey`, read once: rows are kept objects. */
const duplicateKeys = new WeakMap<XtreamSelectionItem, string>();

export const duplicateKeyOf = (item: XtreamSelectionItem): string => {
    let key = duplicateKeys.get(item);
    if (key === undefined) {
        key = duplicateTitleKey(titleOf(item));
        duplicateKeys.set(item, key);
    }
    return key;
};

/** Whether « Sans doublons » is on for the screen shown (never Live). */
export const mergeOn = (
    type: ContentType,
    merge: XtreamMergeDuplicates
): boolean => type !== 'live' && merge[type];

/**
 * « Sans doublons » (C61 2 B): each title's first copy, in the list's order,
 * when it is on for the screen shown; the list itself otherwise. Direct
 * always shows a channel its provider sends twice under the same name once
 * (idea 3, as the old Direct did without a switch): its first row, in the
 * list's order.
 */
export const mergeWhenOn = (
    type: ContentType,
    merge: XtreamMergeDuplicates,
    items: XtreamSelectionItem[]
): XtreamSelectionItem[] =>
    type === 'live'
        ? (groupLiveTwins(items) as XtreamSelectionItem[])
        : mergeOn(type, merge)
          ? (mergeDuplicateTitles(
                items,
                duplicateKeyOf
            ) as XtreamSelectionItem[])
          : items;

export const buildCountMap = (
    streams: XtreamSelectionItem[]
): Map<number, number> => {
    const countMap = new Map<number, number>();
    for (const item of streams) {
        const catId = Number(item.category_id);
        if (!isNaN(catId)) {
            countMap.set(catId, (countMap.get(catId) || 0) + 1);
        }
    }
    return countMap;
};
