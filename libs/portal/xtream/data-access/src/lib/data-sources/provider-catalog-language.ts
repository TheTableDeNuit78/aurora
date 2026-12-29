import {
    frenchOnlyCategories,
    frenchOnlyStreams,
    type LanguageCategory,
    type LanguageRow,
} from './french-only-rows';
import { followFrenchBox, type PcCatalogOwner } from './pc-catalog-language';
import { isPcCatalogRow } from './pc-catalog-rows';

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
 * Rows from a PC's catalog pass as they are: it filtered them already.
 * Loaded with the first list, never at startup.
 */
const fromPc = (rows: readonly object[]): boolean =>
    rows.length === 0 || isPcCatalogRow(rows[0]);

/** Read again from the session, never from the provider. */
const frenchOnly = (owner: PcCatalogOwner, playlistId: string): boolean =>
    followFrenchBox(owner, playlistId, 'provider', (account) =>
        owner.reloadOpenCatalogs(account)
    );

/** The categories every screen lists. */
export function providerCategoriesUnderBox<T extends LanguageCategory>(
    owner: PcCatalogOwner,
    playlistId: string,
    categories: T[]
): T[] {
    if (fromPc(categories)) return categories;
    return frenchOnlyCategories(categories, frenchOnly(owner, playlistId));
}

/** The titles every screen lists; `categories`: all those of their type. */
export function providerRowsUnderBox<T extends LanguageRow>(
    owner: PcCatalogOwner,
    playlistId: string,
    rows: T[],
    categories: readonly LanguageCategory[]
): T[] {
    if (fromPc(rows)) return rows;
    return frenchOnlyStreams(rows, categories, frenchOnly(owner, playlistId));
}
