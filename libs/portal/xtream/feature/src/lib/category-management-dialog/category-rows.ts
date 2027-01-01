import type { XtreamPhoneCategoryList } from '@iptvnator/portal/xtream/data-access';
import type { XCategoryFromDb } from '@iptvnator/services';
import { isForeignLanguageCategory } from '@iptvnator/shared/interfaces';
import { pcCategoryRows, type CategoryWithSelection } from './category-pc-list';

/**
 * The list as the page under the dialog last read it, and its categories on
 * screen (5-CATEGORIES-OUVRE-SUR-LA-LISTE-DEJA-LUE-F3).
 */
export interface KnownCategories {
    readonly categories: readonly XCategoryFromDb[];
    readonly shown: ReadonlySet<number>;
}

/** The base's list; one that should not be empty is read again for 10 s. */
export async function waitForCategories(
    read: () => Promise<XCategoryFromDb[]>,
    expectedCategoryCount: number
): Promise<XCategoryFromDb[]> {
    const retryDeadlineMs = Date.now() + 10000;

    while (true) {
        const categories = await read();

        if (
            categories.length > 0 ||
            expectedCategoryCount === 0 ||
            Date.now() >= retryDeadlineMs
        ) {
            return categories;
        }

        await new Promise((resolve) => setTimeout(resolve, 250));
    }
}

/** The base's categories as the dialog checks them. */
export function categoryRows(
    categories: readonly XCategoryFromDb[],
    frenchOnly: boolean,
    shownByHand: (category: XCategoryFromDb) => boolean
): CategoryWithSelection[] {
    return categories.map((category) => {
        const foreign = frenchOnly && isForeignLanguageCategory(category.name);
        return {
            ...category,
            foreign,
            // Checked means on screen: a foreign category is only while it
            // is shown by hand.
            selected: !category.hidden && (!foreign || shownByHand(category)),
        };
    });
}

/** A phone's list as the dialog checks it: its PC's, or the provider's raw one. */
export function phoneCategoryRows(
    { pc, all }: XtreamPhoneCategoryList,
    playlistId: string,
    type: XCategoryFromDb['type'],
    frenchOnly: boolean
): CategoryWithSelection[] {
    return pc
        ? pcCategoryRows(pc, playlistId, type, frenchOnly)
        : categoryRows(all, frenchOnly, () => false);
}

/**
 * The rows the base gives, over those drawn before it answered: a box changed
 * meanwhile stays as Hugo left it, every other one is the base's.
 */
export function confirmedRows(
    drawn: readonly CategoryWithSelection[],
    now: readonly CategoryWithSelection[],
    read: readonly CategoryWithSelection[]
): CategoryWithSelection[] {
    const before = new Map(drawn.map((row) => [row.id, row.selected]));
    const changed = new Map(
        now
            .filter((row) => row.selected !== before.get(row.id))
            .map((row) => [row.id, row.selected])
    );
    return read.map((row) => ({
        ...row,
        selected: changed.get(row.id) ?? row.selected,
    }));
}
