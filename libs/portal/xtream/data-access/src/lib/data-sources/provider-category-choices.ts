import { DestroyRef } from '@angular/core';
import { createBrowserUserDataStorage } from '@iptvnator/services';
import {
    PHONE_CATEGORIES_CHANGED_EVENT,
    readPhoneCategories,
} from '@iptvnator/services/xtream-phone-categories';
import {
    allSteps,
    phoneApp,
    type Steps,
    type XtreamBackupCategoryType,
} from '@iptvnator/shared/interfaces';
import {
    frenchOnlyCategories,
    frenchOnlyStreamsSteps,
    type LanguageCategory,
    type LanguageRow,
} from './french-only-rows';
import type { PcCatalogOwner } from './pc-catalog-language';
import {
    heardRowsSteps,
    providerHeard,
    type ProviderHeard,
} from './provider-heard-rows';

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
 *
 * With them, the titles his PCs heard in French (4.7, `provider-heard-rows`):
 * whatever is made under these choices is made again when others are heard.
 */
export interface ProviderCategoryChoices {
    /** What was made under the same text still holds; empty: nothing chosen. */
    readonly key: string;
    readonly hidden: ReadonlySet<number>;
    readonly shownByHand: ReadonlySet<number>;
    /** Absent, or `null`: nothing heard in French. */
    readonly heard?: ProviderHeard | null;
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
    const heard = providerHeard(playlistId, type);
    if (hidden.length === 0 && shownByHand.length === 0 && !heard)
        return NOTHING;
    return {
        key: JSON.stringify([
            hidden,
            shownByHand,
            ...(heard ? [heard.key] : []),
        ]),
        hidden: new Set(hidden),
        shownByHand: new Set(shownByHand),
        heard,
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
    choices: ProviderCategoryChoices
): T[] {
    return allSteps(listedRowsSteps(rows, categories, frenchOnly, choices));
}

/** `listedRows`, a few rows at a step. */
export function* listedRowsSteps<T extends LanguageRow>(
    rows: T[],
    categories: readonly LanguageCategory[],
    frenchOnly: boolean,
    choices: ProviderCategoryChoices
): Steps<T[]> {
    const { hidden, shownByHand } = choices;
    const heard: ReadonlyMap<T, T> = frenchOnly
        ? yield* heardRowsSteps(rows, categories, choices)
        : new Map<T, T>();
    const listed = yield* frenchOnlyStreamsSteps(
        hidden.size > 0
            ? rows.filter((row) => !hidden.has(Number(row.category_id)))
            : rows,
        categories,
        frenchOnly,
        (row) => shownByHand.has(Number(row.category_id)) || heard.has(row)
    );
    return heard.size > 0 ? listed.map((row) => heard.get(row) ?? row) : listed;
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
