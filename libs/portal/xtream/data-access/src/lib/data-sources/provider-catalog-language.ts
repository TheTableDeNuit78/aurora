import {
    markShownByHand,
    type LanguageCategory,
    type LanguageRow,
} from './french-only-rows';
import { followFrenchBox, type PcCatalogOwner } from './pc-catalog-language';
import { isPcCatalogRow } from './pc-catalog-rows';
import {
    followCategoryChoices,
    listedCategories,
    listedRows,
    providerCategoryChoices,
} from './provider-category-choices';

/**
 * The provider's own lists under this device's « Show French content only »
 * (3.38, Hugo, 23 Dec 2026 at 02:26, on his phone: « La case que des français
 * est cochée, mais j'ai dû anglais, latin, etc. »). The phone app has no PC to
 * ask: its catalog comes straight from the provider, every language in it.
 * Only Films, Séries and Direct filtered it, in their selection; the loading
 * screen read the foreign categories, and the search, « Titres similaires »
 * and an actor's page the foreign titles. The data source now gives every
 * screen what the PC's database gives it, the rule applied; the session keeps
 * the whole lists, for a favorite or a history row that names a title left
 * out, and for the box when it changes.
 *
 * In the phone app, under his own categories too (4.5): the ones he hides, the
 * ones he shows by hand (`provider-category-choices`).
 *
 * Rows from a PC's catalog pass as they are: it filtered them already.
 * Loaded with the first list, never at startup.
 */
const fromPc = (rows: readonly object[]): boolean =>
    rows.length === 0 || isPcCatalogRow(rows[0]);

/** Read again from the session, never from the provider. */
function frenchOnly(owner: PcCatalogOwner, playlistId: string): boolean {
    followCategoryChoices(owner);
    return followFrenchBox(owner, playlistId, 'provider', (account) =>
        owner.reloadOpenCatalogs(account)
    );
}

/** The categories every screen lists. */
export function providerCategoriesUnderBox<T extends LanguageCategory>(
    owner: PcCatalogOwner,
    playlistId: string,
    type: string,
    categories: T[]
): T[] {
    if (fromPc(categories)) return categories;
    const choices = providerCategoryChoices(playlistId, type);
    const listed = listedCategories(
        categories,
        frenchOnly(owner, playlistId),
        choices
    );
    if (choices.shownByHand.size > 0)
        for (const category of listed)
            if (choices.shownByHand.has(Number(category.category_id)))
                markShownByHand(category);
    return listed;
}

/**
 * The titles every screen lists; `categories`: all those of their type.
 * `hiddenToo`: the search finds those of a hidden category, as on the PC,
 * unless « Sans ce que tu as caché » is on.
 */
export function providerRowsUnderBox<T extends LanguageRow>(
    owner: PcCatalogOwner,
    playlistId: string,
    type: string,
    rows: T[],
    categories: readonly LanguageCategory[],
    hiddenToo = false
): T[] {
    if (fromPc(rows)) return rows;
    const choices = providerCategoryChoices(playlistId, type);
    const listed = listedRows(
        rows,
        categories,
        frenchOnly(owner, playlistId),
        hiddenToo ? { ...choices, hidden: new Set() } : choices
    );
    if (choices.shownByHand.size > 0)
        for (const row of listed)
            if (choices.shownByHand.has(Number(row.category_id)))
                markShownByHand(row);
    return listed;
}
