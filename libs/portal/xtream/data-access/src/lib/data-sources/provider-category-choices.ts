import { DestroyRef } from '@angular/core';
import { createBrowserUserDataStorage } from '@iptvnator/services';
import {
    PHONE_CATEGORIES_CHANGED_EVENT,
    readPhoneCategories,
} from '@iptvnator/services/xtream-phone-categories';
import {
    phoneApp,
    type XtreamBackupCategoryType,
} from '@iptvnator/shared/interfaces';
import {
    frenchOnlyCategories,
    frenchOnlyStreams,
    type LanguageCategory,
    type LanguageRow,
} from './french-only-rows';
import type { PcCatalogOwner } from './pc-catalog-language';

/**
 * The categories Hugo hides or shows by hand, on the provider's own lists (the
 * mobile app, 4.5), as his PC's database applies them: a hidden category
 * leaves with its titles; one of another language shown by hand stays, titles
 * included, whatever « Show French content only » says
 * (`withLanguageException`, content-language-filter.ts). In the phone app
 * only: anywhere else, the lists are as before.
 *
 * Applied when the lists are read, never to what is kept: a category shown
 * again is there at once, without asking the provider its 83 MB.
 */
export interface ProviderCategoryChoices {
    /** What was made under the same text still holds; empty: nothing chosen. */
    readonly key: string;
    readonly hidden: ReadonlySet<number>;
    readonly shownByHand: ReadonlySet<number>;
}

const NOTHING: ProviderCategoryChoices = {
    key: '',
    hidden: new Set(),
    shownByHand: new Set(),
};

/** `movie`, `vod` and `movies` name the same categories. */
const categoryTypeOf = (type: string): XtreamBackupCategoryType =>
    type === 'live' || type === 'series' ? type : 'movies';

export function providerCategoryChoices(
    playlistId: string,
    type: string
): ProviderCategoryChoices {
    if (!phoneApp()) return NOTHING;
    const { hidden, shownByHand } = readPhoneCategories(
        createBrowserUserDataStorage(),
        playlistId,
        categoryTypeOf(type)
    );
    if (hidden.length === 0 && shownByHand.length === 0) return NOTHING;
    return {
        key: JSON.stringify([hidden, shownByHand]),
        hidden: new Set(hidden),
        shownByHand: new Set(shownByHand),
    };
}

/** The categories listed; the same array when none leaves. */
export function listedCategories<T extends LanguageCategory>(
    categories: T[],
    frenchOnly: boolean,
    { hidden, shownByHand }: ProviderCategoryChoices
): T[] {
    const idOf = (category: T) => Number(category.category_id ?? category.id);
    return frenchOnlyCategories(
        hidden.size > 0
            ? categories.filter((category) => !hidden.has(idOf(category)))
            : categories,
        frenchOnly,
        (category) => shownByHand.has(idOf(category))
    );
}

/** The titles listed; `categories`: all those of their type. */
export function listedRows<T extends LanguageRow>(
    rows: T[],
    categories: readonly LanguageCategory[],
    frenchOnly: boolean,
    { hidden, shownByHand }: ProviderCategoryChoices
): T[] {
    return frenchOnlyStreams(
        hidden.size > 0
            ? rows.filter((row) => !hidden.has(Number(row.category_id)))
            : rows,
        categories,
        frenchOnly,
        (row) => shownByHand.has(Number(row.category_id))
    );
}

const followed = new WeakSet<PcCatalogOwner>();

/** His choice changed: the account's open lists are read again, at once. */
export function followCategoryChoices(owner: PcCatalogOwner): void {
    if (!phoneApp() || followed.has(owner)) return;
    followed.add(owner);
    const changed = (event: Event) => {
        const { playlistId } =
            (event as CustomEvent<{ playlistId?: string } | null>).detail ?? {};
        if (playlistId) owner.reloadOpenCatalogs(playlistId);
    };
    window.addEventListener(PHONE_CATEGORIES_CHANGED_EVENT, changed);
    owner.injector
        .get(DestroyRef)
        .onDestroy(() =>
            window.removeEventListener(PHONE_CATEGORIES_CHANGED_EVENT, changed)
        );
}
