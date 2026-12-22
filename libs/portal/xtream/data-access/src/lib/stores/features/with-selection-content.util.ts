import {
    channelNameWithoutFrames,
    duplicateTitleKey,
    foldSearchText,
    mergeDuplicateTitles,
} from '@iptvnator/shared/interfaces';
import { groupLiveTwins } from '../../live-twin-channels.util';
import { ContentType } from '../../xtream-state';
import {
    ParentSelectionStoreLike,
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

export const sortByMode = (
    items: XtreamSelectionItem[],
    sortMode: XtreamCategorySortMode,
    categoryType: ContentType
): XtreamSelectionItem[] => {
    return [...items].sort((a, b) => {
        if (sortMode === 'date-desc') {
            return getItemDate(b, categoryType) - getItemDate(a, categoryType);
        }
        if (sortMode === 'date-asc') {
            return getItemDate(a, categoryType) - getItemDate(b, categoryType);
        }

        if (sortMode === 'rating-desc' || sortMode === 'rating-asc') {
            const ratingA = getNumericRating(a);
            const ratingB = getNumericRating(b);
            // Unrated items always sink to the bottom, regardless
            // of sort direction.
            if (ratingA === null || ratingB === null) {
                if (ratingA !== ratingB) {
                    return ratingA === null ? 1 : -1;
                }
            } else if (ratingA !== ratingB) {
                return sortMode === 'rating-desc'
                    ? ratingB - ratingA
                    : ratingA - ratingB;
            }
            // Equal ratings (or both unrated): alphabetical tiebreak.
            const ratingTitleA = a.title ?? a.name ?? '';
            const ratingTitleB = b.title ?? b.name ?? '';
            return COLLATOR.compare(ratingTitleA, ratingTitleB);
        }

        const titleA = a.title ?? a.name ?? '';
        const titleB = b.title ?? b.name ?? '';
        const byName = COLLATOR.compare(titleA, titleB);
        return sortMode === 'name-asc' ? byName : -byName;
    });
};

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

export const filterBySearchTerm = (
    items: XtreamSelectionItem[],
    searchTerm: string
): XtreamSelectionItem[] => {
    const normalized = foldSearchText(searchTerm.trim());
    if (!normalized) {
        return items;
    }

    return items.filter((item) => {
        const title = (item.title ?? item.name ?? '').toString();
        return foldSearchText(title).includes(normalized);
    });
};

/** Each row's `duplicateTitleKey`, read once: rows are kept objects. */
const duplicateKeys = new WeakMap<XtreamSelectionItem, string>();

export const duplicateKeyOf = (item: XtreamSelectionItem): string => {
    let key = duplicateKeys.get(item);
    if (key === undefined) {
        key = duplicateTitleKey((item.title ?? item.name ?? '').toString());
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
