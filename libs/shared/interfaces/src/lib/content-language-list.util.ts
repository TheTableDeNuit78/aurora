import { isForeignLanguageTitle } from './content-language.util';

/**
 * What Hugo picked himself — his favorites, what he started, his history —
 * under "Show French content only" (choice C56 B, Hugo, 18 Nov 2026 at
 * 01:07: « Je ne vais jamais regarder des séries ou films étrangers. Tu peux
 * me cacher les favoris, les reprises, etc. »). Hidden from view only: the
 * rows, their progress and their order stay saved, and come back unticked.
 * The title alone decides — the label the rails show ("AR", "DE") — not the
 * category, which a category shown again by hand (C40 B) would contradict.
 * The same array when nothing is hidden, so a signal does not see a change.
 * `heardInFrench`, asked of a foreign title only, keeps one the desktop's
 * listening heard in French, as the catalog shows it (C142 a, Hugo, 25 Nov
 * 2026 at 16:15: « je ne veux pas cacher un film en fr »).
 * Its own file since that last argument: `content-language.util.ts` stays
 * under the 400 lines of `max-lines`.
 */
export function withoutForeignLanguageTitles<T>(
    items: readonly T[],
    frenchOnly: boolean,
    titleOf: (item: T) => string | null | undefined,
    heardInFrench?: (item: T) => boolean
): readonly T[] {
    if (!frenchOnly) return items;
    const kept = items.filter(
        (item) =>
            !isForeignLanguageTitle(titleOf(item)) ||
            heardInFrench?.(item) === true
    );
    return kept.length === items.length ? items : kept;
}
