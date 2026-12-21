import { computed, type Signal } from '@angular/core';

/** A category as the store keeps it: from the provider, or from the database. */
interface StoredCategory {
    readonly category_id?: string | number | null;
    readonly id?: string | number | null;
    readonly category_name?: string | null;
    readonly name?: string | null;
}

/** The store's lists the account's category names are read from. */
export interface XtreamCategoryNamesSource {
    readonly currentPlaylist: Signal<{ readonly id?: string } | null>;
    readonly vodCategories: Signal<readonly object[]>;
    readonly vodCategoriesPlaylistId: Signal<string | null>;
    readonly serialCategories: Signal<readonly object[]>;
}

/**
 * D1202 on Xtream's grids (Hugo, 21 Nov 2026 at 21:21: « meme les defauts
 * rencontre sont aussi corriger ? »): each category of the account by the id
 * a title carries in `category_id`, so a card without a language tag wears
 * its category's (`app-grid-list`'s `categoryNames`, dc6918c15), as the old
 * card's `langueDuTitre(nom, catégorie)` (MediaCard.tsx:80).
 *
 * Keyed as the route and the titles are: the provider's `category_id` on the
 * web, the stored row's `id` on the desktop (a title's `category_id` is
 * `categories.id` there, measured on 21 Nov 2026 at 22:19). The films'
 * categories are another account's until the store has read this one's
 * (`vodCategoriesPlaylistId`): none then. Null where there is nothing to
 * read: the cards keep their tag only, as before.
 */
export function createXtreamCatalogCategoryNames(
    contentType: Signal<string | null | undefined>,
    store: XtreamCategoryNamesSource
): Signal<ReadonlyMap<string, string> | null> {
    const films = computed(() => {
        const playlistId = store.currentPlaylist()?.id;
        return playlistId && store.vodCategoriesPlaylistId() === playlistId
            ? namesById(store.vodCategories())
            : null;
    });
    const series = computed(() => namesById(store.serialCategories()));
    return computed(() => {
        switch (contentType()) {
            case 'vod':
                return films();
            case 'series':
                return series();
            default:
                return null;
        }
    });
}

/**
 * Direct's categories by the id a channel carries in `category_id`, keyed as
 * {@link createXtreamCatalogCategoryNames} keys the films': a channel of a
 * category that says 4K wears « 4K » (`app-grid-list`'s `categoryNames`;
 * Hugo, 27 Nov 2026 at 12:45). On the desktop, a stored row's `id` belongs to
 * one account only, so another account's list names none of these channels.
 */
export function createXtreamLiveCategoryNames(store: {
    readonly liveCategories: Signal<readonly object[]>;
}): Signal<ReadonlyMap<string, string> | null> {
    return computed(() => namesById(store.liveCategories()));
}

function namesById(
    categories: readonly object[]
): ReadonlyMap<string, string> | null {
    const names = new Map<string, string>();
    for (const category of categories as readonly StoredCategory[]) {
        const id = category.category_id ?? category.id;
        const name = category.name ?? category.category_name;
        if (id != null && name) names.set(String(id), name);
    }
    return names.size > 0 ? names : null;
}
