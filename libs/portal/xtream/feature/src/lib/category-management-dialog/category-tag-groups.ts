import { categoryLabel } from '@iptvnator/shared/interfaces';

/**
 * The old Aurora's « Catégories à afficher » listed the categories by the tag
 * their provider writes on the name (`CatalogBrowser.tsx:63-69`, :1061-1075):
 * « |FR| Action », « Action [FR] », « EN | Drama ». The fullest group first;
 * the categories without a tag last, under a name of the app's own.
 *
 * The tag is the label the categories column groups by too (`categoryLabel`,
 * C310): one reading for both, where each had its own and the same
 * « VOD - ACTION [FR] » was FR here, VOD in the column.
 */

export interface CategoryTagGroup<T> {
    /** `null`: the categories without a tag. */
    readonly tag: string | null;
    readonly items: readonly T[];
}

/**
 * Better than the old one, on the rule of the categories column (C69 A,
 * `category-prefix-groups.ts`): a tag makes a group from two categories — a
 * box over one category says nothing its own box does not — and a tag alone
 * joins the untagged. Without any group, one untagged group: the list draws
 * it flat, with no « OTHERS » over everything.
 */
export function groupByTag<T extends { name: string }>(
    categories: readonly T[]
): CategoryTagGroup<T>[] {
    const tags = categories.map((category) => categoryLabel(category.name));
    const tally = new Map<string | null, number>();
    for (const tag of tags) tally.set(tag, (tally.get(tag) ?? 0) + 1);
    const groups = new Map<string | null, T[]>();
    categories.forEach((category, index) => {
        const tag = (tally.get(tags[index]) ?? 0) >= 2 ? tags[index] : null;
        const own = groups.get(tag);
        if (own) own.push(category);
        else groups.set(tag, [category]);
    });
    return [...groups]
        .map(([tag, items]) => ({ tag, items }))
        .sort(
            (a, b) =>
                Number(a.tag === null) - Number(b.tag === null) ||
                b.items.length - a.items.length
        );
}

/** A group as drawn: its head tells the whole of it, `rows` those built. */
export interface CategoryGroupRows<T> extends CategoryTagGroup<T> {
    readonly rows: readonly T[];
}

/** The first `count` rows of the list, each under its whole group. */
export function firstOfGroups<T>(
    groups: readonly CategoryTagGroup<T>[],
    count: number
): CategoryGroupRows<T>[] {
    const drawn: CategoryGroupRows<T>[] = [];
    let left = count;
    for (const group of groups) {
        if (left <= 0) break;
        drawn.push({ ...group, rows: group.items.slice(0, left) });
        left -= group.items.length;
    }
    return drawn;
}
