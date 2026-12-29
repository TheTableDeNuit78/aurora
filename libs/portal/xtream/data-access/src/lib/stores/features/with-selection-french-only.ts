import { computed, inject } from '@angular/core';
import { HeardFrenchTitles, SettingsStore } from '@iptvnator/services';
import {
    isForeignLanguageCategory,
    isForeignLanguageTitle,
} from '@iptvnator/shared/interfaces';
import { isPcCatalogRow } from '../../data-sources/pc-catalog-rows';
import type { ContentType } from '../../xtream-state';
import {
    categoriesOfType,
    streamsOfType,
    visibleStreamsOfType,
} from './with-selection-content.util';
import type {
    ParentSelectionStoreLike,
    XtreamSelectionCategory,
    XtreamSelectionItem,
} from './with-selection.models';

// "Show French content only" off the desktop database — the phone through
// the PC's server, a browser (3R-TEL-LANGUE-CONTENU-F5, 8 Dec 2026). On the
// PC the database applies it (`frenchContentCondition`,
// content-language-filter.ts): a row stays unless its category or its title
// is of another language, or the listening heard it in French. Elsewhere the
// store held every row, and Films, Séries and Direct showed « EN - … » and
// « |DE| … » (T-CATALOGUE-A, 7 Dec 2026 at 21:29). Same rule here, read from
// the setting at once: unticked, everything comes back without a reload.

/** Each row's title verdict, read once: rows are kept objects. */
const foreignTitles = new WeakMap<XtreamSelectionItem, boolean>();

const isForeignTitle = (item: XtreamSelectionItem): boolean => {
    let foreign = foreignTitles.get(item);
    if (foreign === undefined) {
        foreign = isForeignLanguageTitle(item.title ?? item.name);
        foreignTitles.set(item, foreign);
    }
    return foreign;
};

/** A category of another language, unless the PC's catalog kept it. */
const isForeignCategory = (category: XtreamSelectionCategory): boolean =>
    !isPcCatalogRow(category) &&
    isForeignLanguageCategory(category.category_name ?? category.name);

/**
 * The rows "Show French content only" keeps: those of a category of another
 * language leave, and those whose title is ("EN - …"), unless
 * `heardInFrench` says the listening heard it in French (asked of a leaving
 * row only) or the row came from the PC's catalog, already filtered there.
 * The same array when nothing leaves, so what reads it sees no change.
 */
export function frenchOnlyStreams<T extends XtreamSelectionItem>(
    items: T[],
    categories: readonly XtreamSelectionCategory[],
    frenchOnly: boolean,
    heardInFrench?: (item: T) => boolean
): T[] {
    if (!frenchOnly) return items;
    const foreignCategoryIds = new Set<number>();
    for (const category of categories) {
        const id = Number(category.category_id ?? category.id);
        if (!Number.isNaN(id) && isForeignCategory(category)) {
            foreignCategoryIds.add(id);
        }
    }
    const kept = items.filter(
        (item) =>
            !(
                foreignCategoryIds.has(Number(item.category_id)) ||
                isForeignTitle(item)
            ) ||
            isPcCatalogRow(item) ||
            heardInFrench?.(item) === true
    );
    return kept.length === items.length ? items : kept;
}

/**
 * The categories the column and the chips list under "Show French content
 * only": none of another language ("EN - Action"); those that name none
 * ("4K", "Nouveautés") stay. The same array when none leaves.
 */
export function frenchOnlyCategories<T extends XtreamSelectionCategory>(
    categories: T[],
    frenchOnly: boolean
): T[] {
    if (!frenchOnly) return categories;
    const kept = categories.filter((category) => !isForeignCategory(category));
    return kept.length === categories.length ? categories : kept;
}

/** What the selection reads of the parent store's catalog, by type. */
export interface ShownCatalog {
    /** The rows a screen shows, before its sections, search and sort. */
    readonly streams: (type: ContentType) => XtreamSelectionItem[];
    /** The rows each category's count is made of. */
    readonly counted: (type: ContentType) => XtreamSelectionItem[];
    /** The categories its column and its chips list. */
    readonly categories: (type: ContentType) => XtreamSelectionCategory[];
}

type ShownCatalogParent = ParentSelectionStoreLike & {
    currentPlaylist?: () => { id?: string } | null;
};

const TYPES: readonly ContentType[] = ['live', 'vod', 'series'];

/**
 * The catalog as the selection shows it. With the desktop database
 * (`withDatabase()`): as before, untouched — the database already applied
 * the option, and a second pass would hide again a category shown by hand
 * (C40 B); nothing more is computed there. Elsewhere: one memo per type, of
 * the rows and of the categories, read again when the setting, a list or the
 * heard titles change. Call it in an injection context.
 */
export function injectShownCatalog(
    parent: ShownCatalogParent,
    withDatabase: () => boolean
): ShownCatalog {
    const settings = inject(SettingsStore);
    const heard = inject(HeardFrenchTitles);
    const frenchOnly = () => settings.showFrenchContentOnly?.() !== false;
    const rows = new Map<ContentType, () => XtreamSelectionItem[]>();
    const lists = new Map<ContentType, () => XtreamSelectionCategory[]>();
    for (const type of TYPES) {
        rows.set(
            type,
            computed(() =>
                frenchOnlyStreams(
                    streamsOfType(parent, type),
                    categoriesOfType(parent, type),
                    frenchOnly(),
                    (item) =>
                        heard.has(
                            parent.currentPlaylist?.()?.id,
                            type === 'vod' ? 'movie' : type,
                            item.xtream_id ?? item.stream_id ?? item.series_id,
                            item.title ?? item.name,
                            item.category_id
                        )
                )
            )
        );
        lists.set(
            type,
            computed(() =>
                frenchOnlyCategories(
                    categoriesOfType(parent, type),
                    frenchOnly()
                )
            )
        );
    }
    const shownRows = (type: ContentType) =>
        rows.get(type)?.() ?? streamsOfType(parent, type);
    return {
        streams: (type) =>
            withDatabase()
                ? visibleStreamsOfType(parent, type, true)
                : shownRows(type),
        counted: (type) =>
            withDatabase() ? streamsOfType(parent, type) : shownRows(type),
        categories: (type) =>
            withDatabase()
                ? categoriesOfType(parent, type)
                : (lists.get(type)?.() ?? categoriesOfType(parent, type)),
    };
}
