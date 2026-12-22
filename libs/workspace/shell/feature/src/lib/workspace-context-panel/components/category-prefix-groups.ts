/**
 * The old Aurora's category column grouped a long list by the prefix
 * providers put on their names — « FR - Action », « EN | Drama »,
 * « |EU| DAZN » — under headers that fold (C69 A, Hugo 18 Nov 2026 at 14:00;
 * `notes/ecrans-ancien/films.md` § 1 « Groupes de la colonne », § 2.4, and
 * his capture of Direct, `125224.png`, « ▾ AF 11 »).
 *
 * Its rule: more than 12 categories shown, at least two prefixes each shared
 * by two categories or more; the groups A to Z, after the categories without
 * a shared prefix, which keep their order. Inside a group a name drops its
 * prefix — only that one: « |FR| VOD - Kids » reads « VOD - Kids » under FR.
 */

/** « |EU| DAZN » — a tag between bars, spaces allowed inside. */
const BARRED = /^\s*\|\s*([\p{L}\p{N} ]{1,14}?)\s*\|\s*/u;
/** « FR - Action », « EN | Drama », « UK: News », « 4K • Nature ». */
const LEADING = /^\s*([\p{L}\p{N}&+]{1,14}?)\s*[-|:•·/]\s+/u;

/** More than this many shown categories before any grouping. */
const FLAT_UP_TO = 12;

function matchPrefix(name: string): RegExpExecArray | null {
    return BARRED.exec(name) ?? LEADING.exec(name);
}

/** The provider's prefix of a category name, upper-cased, or `null`. */
export function categoryPrefix(name: string): string | null {
    const match = matchPrefix(name);
    const prefix = match?.[1].trim();
    return prefix ? prefix.toUpperCase() : null;
}

/** The name shown inside its group: without the prefix that groups it. */
export function stripCategoryPrefix(name: string): string {
    const match = matchPrefix(name);
    if (!match) {
        return name;
    }
    const rest = name.slice(match[0].length).trim();
    return rest || name;
}

export interface CategoryPrefixGroup<T> {
    readonly prefix: string;
    readonly items: readonly T[];
}

export interface CategoryPrefixGrouping<T> {
    /** Categories without a shared prefix, first, in the list's order. */
    readonly loose: readonly T[];
    /** One group per shared prefix, A to Z. */
    readonly groups: readonly CategoryPrefixGroup<T>[];
    /**
     * After the groups, what goes to the bottom (`sinks`): the categories
     * without a shared prefix, in the list's order, then the groups whose
     * every category goes down, A to Z. Empty without `sinks`.
     */
    readonly sunkLoose: readonly T[];
    readonly sunkGroups: readonly CategoryPrefixGroup<T>[];
}

/**
 * The column's groups, or `null` when the list stays flat (12 or fewer
 * categories, or fewer than two shared prefixes). `nameOf` gives each
 * category's shown name; an empty one (an entry the app adds, such as a
 * provider's « All ») is never grouped.
 *
 * `sinks` names the categories that go to the bottom (Direct: the streaming
 * platforms, C84 A, and the 4K / 8K / UHD ones — Hugo, 27 Nov 2026 at 02:38:
 * « tous les trucs 4K […] vont tout en bas »). The flat list already has them
 * last, so inside a group they close it; without a group, or in a group made
 * of them alone, they leave the top of the column for its bottom — before,
 * « 4K UHD » stayed above every group.
 */
export function groupCategoriesByPrefix<T>(
    items: readonly T[],
    nameOf: (item: T) => string,
    sinks?: (item: T) => boolean
): CategoryPrefixGrouping<T> | null {
    if (items.length <= FLAT_UP_TO) {
        return null;
    }
    const prefixes = items.map((item) => categoryPrefix(nameOf(item) ?? ''));
    const tally = new Map<string, number>();
    for (const prefix of prefixes) {
        if (prefix) {
            tally.set(prefix, (tally.get(prefix) ?? 0) + 1);
        }
    }
    const byPrefix = new Map<string, T[]>();
    const loose: T[] = [];
    items.forEach((item, index) => {
        const prefix = prefixes[index];
        if (prefix && (tally.get(prefix) ?? 0) >= 2) {
            const members = byPrefix.get(prefix) ?? [];
            members.push(item);
            byPrefix.set(prefix, members);
        } else {
            loose.push(item);
        }
    });
    if (byPrefix.size < 2) {
        return null;
    }
    const groups = [...byPrefix.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([prefix, members]) => ({ prefix, items: members }));
    if (!sinks) {
        return { loose, groups, sunkLoose: [], sunkGroups: [] };
    }
    return {
        loose: loose.filter((item) => !sinks(item)),
        groups: groups.filter((g) => !g.items.every(sinks)),
        sunkLoose: loose.filter(sinks),
        sunkGroups: groups.filter((g) => g.items.every(sinks)),
    };
}
