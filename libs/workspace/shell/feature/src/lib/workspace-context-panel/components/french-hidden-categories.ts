import {
    ALSO_IN_FRENCH_CATEGORY_IDS,
    ALSO_IN_FRENCH_CATEGORY_NAME,
    categoryLanguageCode,
    isForeignLanguageCategory,
} from '@iptvnator/shared/interfaces';

/** What the notice needs of a stored category. */
export interface FrenchHiddenCategoryRow {
    readonly id: number;
    readonly name: string | null | undefined;
    readonly xtream_id?: number;
    readonly hidden: boolean;
}

/**
 * A category in French: it names a language ("FR| Action", "VOD | VF",
 * "BE | Films") and "Show French content only" keeps it. "Nouveautés",
 * "4K" or "VOD | Action" name none: they are not counted.
 */
export function isFrenchCategory(name: string | null | undefined): boolean {
    return (
        categoryLanguageCode(name) !== null && !isForeignLanguageCategory(name)
    );
}

/**
 * « Aussi en français », the app's own category of titles heard in French:
 * its name says French, but it is not one of the provider's.
 */
function isAlsoInFrench(row: FrenchHiddenCategoryRow): boolean {
    return (
        row.xtream_id === ALSO_IN_FRENCH_CATEGORY_IDS.movies ||
        row.xtream_id === ALSO_IN_FRENCH_CATEGORY_IDS.series ||
        row.name === ALSO_IN_FRENCH_CATEGORY_NAME
    );
}

/**
 * 3R-CATEGORIES-FR-CACHEES C (C406 C, Hugo, 8 Dec 2026 at 08:18): the
 * French categories of a list when every one of them is hidden while
 * "Show French content only" is on — the screen then shows none of them.
 * Empty when the option is off, when one French category is shown, or when
 * the list has none.
 */
export function hiddenFrenchCategories<T extends FrenchHiddenCategoryRow>(
    categories: readonly T[],
    frenchOnly: boolean
): T[] {
    if (!frenchOnly) return [];
    const french = categories.filter(
        (row) => !isAlsoInFrench(row) && isFrenchCategory(row.name)
    );
    // Truthiness, as the categories dialog reads it: a stored 1 is hidden.
    if (french.some((row) => !row.hidden)) return [];
    return french;
}
