import type {
    XtreamPcCategory,
    XtreamPcCategoryChange,
} from '@iptvnator/portal/xtream/data-access';
import type { DatabaseService, XCategoryFromDb } from '@iptvnator/services';
import {
    isForeignLanguageCategory,
    PC_CATALOG_FRENCH,
} from '@iptvnator/shared/interfaces';

export interface CategoryWithSelection extends XCategoryFromDb {
    selected: boolean;
    /**
     * Of another language while "Show French content only" is on: checked
     * only when Hugo shows it by hand (choice C40 B, 17 Nov 2026 at 11:12).
     */
    foreign: boolean;
}

/**
 * What a save writes, the PC's base and the phone's request alike: a foreign
 * category left unchecked keeps its own visibility — the option alone keeps
 * it off screen, and turning the option off brings it back as before.
 */
export function visibilityChange(
    categories: readonly CategoryWithSelection[]
): {
    readonly hide: CategoryWithSelection[];
    readonly show: CategoryWithSelection[];
} {
    return {
        hide: categories.filter(
            (c) => !c.selected && !(c.foreign && !c.hidden)
        ),
        show: categories.filter((c) => c.selected),
    };
}

/** Writes it in the PC's base: the ones to hide, then the ones to show. */
export async function writeVisibility(
    base: Pick<DatabaseService, 'updateCategoryVisibility'>,
    categories: readonly CategoryWithSelection[]
): Promise<void> {
    const { hide, show } = visibilityChange(categories);
    for (const [rows, hidden] of [
        [hide, true],
        [show, false],
    ] as const) {
        const ids = rows.map((c) => c.id);
        if (
            ids.length > 0 &&
            !(await base.updateCategoryVisibility(ids, hidden, true))
        )
            throw new Error('Saving explicit category visibility failed.');
    }
}

/**
 * 3R-TEL-CATEGORIES-GERER-F5 (Hugo, 8 Dec 2026: « j'aimerais comme avoir sur
 * pc cache nimporte quelle cate dans direct pareil pour film et serie »;
 * 19:17, « B »): the PC's own list as the phone's dialog draws it — checked
 * as the PC's dialog would. A foreign one is checked while the PC shows it
 * by hand (`fr` kept); `id` is the provider's, as in the phone's lists.
 */
export function pcCategoryRows(
    list: readonly XtreamPcCategory[],
    playlistId: string,
    type: XCategoryFromDb['type'],
    frenchOnly: boolean
): CategoryWithSelection[] {
    return list.map((category) => {
        const foreign = frenchOnly && isForeignLanguageCategory(category.name);
        return {
            id: category.xtreamId,
            xtream_id: category.xtreamId,
            name: category.name,
            playlist_id: playlistId,
            type,
            hidden: category.hidden,
            foreign,
            selected:
                !category.hidden &&
                (!foreign || category.fr === PC_CATALOG_FRENCH.kept),
        };
    });
}

/** The phone's save, in the provider's ids: the PC writes it as its own. */
export function pcCategoryChange(
    categories: readonly CategoryWithSelection[],
    frenchOnly: boolean
): XtreamPcCategoryChange {
    const { hide, show } = visibilityChange(categories);
    return {
        hide: hide.map((c) => c.xtream_id),
        show: show.map((c) => c.xtream_id),
        // Box off: the PC's list shown by hand stays as it is, as there.
        ...(frenchOnly
            ? {
                  shownByHand: categories
                      .filter((c) => c.foreign && c.selected)
                      .map((c) => c.xtream_id),
              }
            : {}),
    };
}
