import {
    allSteps,
    isForeignLanguageCategory,
    isForeignLanguageTitle,
    ROWS_A_STEP,
    type Steps,
} from '@iptvnator/shared/interfaces';
import { isPcCatalogRow } from './pc-catalog-rows';

/** What the rule reads of a title: its category and its name. */
export interface LanguageRow {
    readonly category_id?: string | number | null;
    readonly name?: string;
    readonly title?: string;
}

/** What the rule reads of a category. */
export interface LanguageCategory {
    readonly category_id?: string | number;
    readonly category_name?: string;
    readonly id?: string | number;
    readonly name?: string;
}

/** Each row's title verdict, read once: rows are kept objects. */
const foreignTitles = new WeakMap<LanguageRow, boolean>();

const isForeignTitle = (item: LanguageRow): boolean => {
    let foreign = foreignTitles.get(item);
    if (foreign === undefined) {
        foreign = isForeignLanguageTitle(item.title ?? item.name);
        foreignTitles.set(item, foreign);
    }
    return foreign;
};

/**
 * The categories and titles the phone lists because Hugo shows them by hand
 * (the mobile app, 4.5): the screens' own pass leaves them. Kept by object, as
 * the PC's rows are (`pc-catalog-rows`).
 */
const rowsShownByHand = new WeakSet<object>();

export function markShownByHand(row: object): void {
    rowsShownByHand.add(row);
}

export const isShownByHand = (row: object): boolean => rowsShownByHand.has(row);

/** A category of another language, unless the PC's catalog kept it. */
const isForeignCategory = (category: LanguageCategory): boolean =>
    !isPcCatalogRow(category) &&
    isForeignLanguageCategory(category.category_name ?? category.name);

/**
 * The rows "Show French content only" keeps: those of a category of another
 * language leave, and those whose title is ("EN - …"), unless
 * `heardInFrench` says the listening heard it in French (asked of a leaving
 * row only) or the row came from the PC's catalog, already filtered there.
 * The same array when nothing leaves, so what reads it sees no change.
 */
export function frenchOnlyStreams<T extends LanguageRow>(
    items: T[],
    categories: readonly LanguageCategory[],
    frenchOnly: boolean,
    heardInFrench?: (item: T) => boolean
): T[] {
    return allSteps(
        frenchOnlyStreamsSteps(items, categories, frenchOnly, heardInFrench)
    );
}

/** `frenchOnlyStreams`, a few rows at a step. */
export function* frenchOnlyStreamsSteps<T extends LanguageRow>(
    items: T[],
    categories: readonly LanguageCategory[],
    frenchOnly: boolean,
    heardInFrench?: (item: T) => boolean
): Steps<T[]> {
    if (!frenchOnly) return items;
    const foreignCategoryIds = new Set<number>();
    for (const category of categories) {
        const id = Number(category.category_id ?? category.id);
        if (!Number.isNaN(id) && isForeignCategory(category)) {
            foreignCategoryIds.add(id);
        }
    }
    const kept: T[] = [];
    let read = 0;
    for (const item of items) {
        if (++read % ROWS_A_STEP === 0) yield;
        if (
            !(
                foreignCategoryIds.has(Number(item.category_id)) ||
                isForeignTitle(item)
            ) ||
            isPcCatalogRow(item) ||
            heardInFrench?.(item) === true
        )
            kept.push(item);
    }
    return kept.length === items.length ? items : kept;
}

/**
 * The categories listed under "Show French content only": none of another
 * language ("EN - Action"); those that name none ("4K", "Nouveautés") stay.
 * `shownByHand` (asked of a leaving one only) keeps it all the same. The same
 * array when none leaves.
 */
export function frenchOnlyCategories<T extends LanguageCategory>(
    categories: T[],
    frenchOnly: boolean,
    shownByHand?: (category: T) => boolean
): T[] {
    if (!frenchOnly) return categories;
    const kept = categories.filter(
        (category) =>
            !isForeignCategory(category) || shownByHand?.(category) === true
    );
    return kept.length === categories.length ? categories : kept;
}
