/**
 * The old Aurora's « Catégories à afficher » listed the categories by the tag
 * their provider writes on the name (`CatalogBrowser.tsx:63-69`, :1061-1075):
 * « |FR| Action », « Action [FR] », « EN | Drama ». The fullest group first;
 * the categories without a tag last, under a name of the app's own.
 *
 * Better than the old reading: a dash parts a tag from the name only when a
 * space touches it (« FR - Action », « AR- Films »), or after a code of two
 * capitals (« FR-Action »). Otherwise it is one word — the old one filed
 * « Sci-Fi » under « SCI » and « Hip-Hop » under « HIP ».
 */
const TAGS = [
    /^\s*\|\s*([\p{L}0-9 ]{2,14}?)\s*\|/u,
    /\[([A-Za-zÀ-ÿ .]{2,12})\]\s*$/,
    /^\s*\[?(\p{L}{2,4})\]?(?:\s*[|:]|\s+[-–—]|[-–—]\s)/u,
    /^\s*\[?([A-Z]{2})\]?[-–—]/,
];

/** The provider's tag, upper-cased, or `null`. */
export function categoryTag(name: string): string | null {
    for (const tag of TAGS) {
        const found = tag.exec(name)?.[1].trim();
        if (found) return found.toUpperCase();
    }
    return null;
}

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
    const tags = categories.map((category) => categoryTag(category.name));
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
