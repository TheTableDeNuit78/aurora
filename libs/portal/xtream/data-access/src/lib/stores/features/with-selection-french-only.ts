import { computed, inject } from '@angular/core';
import { HeardFrenchTitles, SettingsStore } from '@iptvnator/services';
import {
    frenchOnlyCategories,
    frenchOnlyStreams,
    isShownByHand,
} from '../../data-sources/french-only-rows';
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
// the setting at once. Since 3.38 the phone's data source gives its lists
// filtered (`provider-catalog-language.ts`): this pass finds nothing left to
// take out of them, and unticked they come back as soon as they are read again.

export { frenchOnlyCategories, frenchOnlyStreams };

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
                        isShownByHand(item) ||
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
                    frenchOnly(),
                    isShownByHand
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
