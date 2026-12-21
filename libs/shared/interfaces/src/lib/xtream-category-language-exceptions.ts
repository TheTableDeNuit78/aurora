/**
 * The other-language categories Hugo shows by hand while "Show French content
 * only" is on (Hugo, 17 Nov 2026 at 11:12, choice C40 B: « on coche l'option
 * seulement les Français, mais derrière on peut activer quand même certaines
 * catégories étrangères à la main, sans qu'elle soit bloquée »).
 *
 * Kept apart from the explicit visibility choices: a category shown this way
 * keeps its own `hidden` flag, so turning the option off changes nothing
 * else. One app-state row per Xtream source, keyed like the explicit
 * visibility by the provider's category id and type, which a catalog refresh
 * keeps.
 */
export const XTREAM_CATEGORY_LANGUAGE_EXCEPTIONS_PREFIX =
    'xtream-category-language-exceptions:';

export const xtreamCategoryLanguageExceptionsKey = (playlistId: string) =>
    XTREAM_CATEGORY_LANGUAGE_EXCEPTIONS_PREFIX + playlistId;

export type XtreamLanguageExceptionCategoryType = 'live' | 'movies' | 'series';

export interface XtreamCategoryLanguageExceptions {
    version: 1;
    categories: {
        categoryType: XtreamLanguageExceptionCategoryType;
        xtreamId: number;
    }[];
}

const CATEGORY_TYPES: readonly string[] = ['live', 'movies', 'series'];

/** Empty for a missing or cleared row; throws on an unreadable one. */
export function parseXtreamCategoryLanguageExceptions(
    raw: string | null | undefined
): XtreamCategoryLanguageExceptions['categories'] {
    if (!raw) return [];
    let value: XtreamCategoryLanguageExceptions;
    try {
        value = JSON.parse(raw) as XtreamCategoryLanguageExceptions;
    } catch {
        throw new Error('Category language exceptions are unreadable.');
    }
    if (
        value?.version !== 1 ||
        !Array.isArray(value.categories) ||
        !value.categories.every(
            (row) =>
                row &&
                CATEGORY_TYPES.includes(row.categoryType) &&
                typeof row.xtreamId === 'number' &&
                Number.isFinite(row.xtreamId)
        )
    )
        throw new Error('Category language exceptions are unreadable.');
    return value.categories;
}

export function serializeXtreamCategoryLanguageExceptions(
    categories: XtreamCategoryLanguageExceptions['categories']
): string {
    const unique = new Map(
        categories.map((row) => [`${row.categoryType}:${row.xtreamId}`, row])
    );
    if (unique.size === 0) return '';
    const value: XtreamCategoryLanguageExceptions = {
        version: 1,
        categories: [...unique.values()].map(({ categoryType, xtreamId }) => ({
            categoryType,
            xtreamId,
        })),
    };
    return JSON.stringify(value);
}
