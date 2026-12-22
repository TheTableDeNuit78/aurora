import {
    isForeignLanguageCategory,
    PC_CATALOG_FRENCH,
} from '@iptvnator/shared/interfaces';

/** A stored category of the PC's own base (`getAllCategories`). */
export interface ForeignHiddenDbRow {
    readonly name: string | null | undefined;
    readonly xtream_id: number;
    readonly hidden: boolean;
}

/** A category of the PC's list, as a phone its PC feeds reads it. */
export interface ForeignHiddenPcRow {
    readonly xtreamId: number;
    readonly name: string;
    readonly hidden: boolean;
    readonly fr?: number;
}

/**
 * 4-3 (C119 4; Hugo, 24 Nov 2026: « oui »): the categories "Show French
 * content only" alone keeps off the column — of another language, not hidden
 * by hand (unticking the option would not bring those back), not shown by
 * hand in « Catégories à afficher » (`shownByHand`, the provider's ids). The
 * old Aurora's « ⊘ N d’une autre langue » (`CatalogBrowser.tsx:522`: the
 * hidden ones less those hidden by hand). Truthiness for `hidden`, as the
 * categories dialog reads it: a stored 1 is hidden.
 */
export function foreignHiddenInBase(
    rows: readonly ForeignHiddenDbRow[],
    shownByHand: ReadonlySet<number>
): number {
    return rows.filter(
        (row) =>
            !row.hidden &&
            !shownByHand.has(row.xtream_id) &&
            isForeignLanguageCategory(row.name)
    ).length;
}

/**
 * The same count from the PC's list on a phone: shown by hand is the PC's
 * `kept` mark on a category of another language, as the phone's categories
 * dialog reads it (`pcCategoryRows`).
 */
export function foreignHiddenInPcList(
    rows: readonly ForeignHiddenPcRow[]
): number {
    return rows.filter(
        (row) =>
            !row.hidden &&
            row.fr !== PC_CATALOG_FRENCH.kept &&
            isForeignLanguageCategory(row.name)
    ).length;
}
