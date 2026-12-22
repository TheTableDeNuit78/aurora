import {
    CARD_TITLE_LANGUAGE,
    type TmdbMediaType,
} from '@iptvnator/shared/interfaces';

/** The main's calls; an older main, or the web, has none. */
export type CardTitleCopiesBridge = Pick<
    NonNullable<Window['electron']>,
    'dbGetTmdbCardTitlesUnnamed' | 'dbGetTmdbCardProviderPosters'
>;

/**
 * 3B-C204D-COPIES-SANS-NOM-F1 (C204 d; Hugo, C260 1: « son choix gardé, la
 * carte et la fiche suivent »): the shown copies TMDB was asked about and left
 * without a name to wear — a miss, or a match on the provider's own name —,
 * which the cards' names (`names`) never hold. A sheet's choice reads them, so
 * the copies of its title and year among them follow it at once, not at their
 * next pass (7 days for a miss, 30 for a match); `followTitleChoice` keeps
 * only those. None under an older main; a failure reads none, said once, and
 * the sheet's copy and the named ones follow all the same.
 */
export async function readUnnamedCardTitles(
    bridge: CardTitleCopiesBridge,
    mediaType: TmdbMediaType
): Promise<readonly string[]> {
    if (!bridge.dbGetTmdbCardTitlesUnnamed) return [];
    try {
        const titles = await bridge.dbGetTmdbCardTitlesUnnamed(
            CARD_TITLE_LANGUAGE,
            mediaType === 'movie' ? 'movie' : 'series'
        );
        return Array.isArray(titles) ? titles : [];
    } catch (error) {
        console.warn('[C204 d] unnamed card titles not read:', error);
        return [];
    }
}

/**
 * 3B-C204D-AUTO-AFFICHE-F1 (C204 d; Hugo, C260 1: « les homonymes avec leur
 * affiche, leur année ET leur réalisateur »): the provider's TMDB poster of
 * each title « Automatique » follows (title → poster address), read as the
 * pass reads it, so same-titled, same-year namesakes only that poster parts
 * take at once the name the pass would give them. None under an older main,
 * nor for a title without one; a failure reads none, said once, and the
 * cards follow all the same, by a search without the poster.
 */
export async function readProviderPosters(
    bridge: CardTitleCopiesBridge,
    mediaType: TmdbMediaType,
    titles: readonly string[]
): Promise<ReadonlyMap<string, string>> {
    const posters = new Map<string, string>();
    if (!bridge.dbGetTmdbCardProviderPosters || titles.length === 0)
        return posters;
    try {
        const rows = await bridge.dbGetTmdbCardProviderPosters(
            mediaType === 'movie' ? 'movie' : 'series',
            [...titles]
        );
        for (const row of Array.isArray(rows) ? rows : []) {
            if (typeof row?.providerPoster === 'string')
                posters.set(row.title, row.providerPoster);
        }
    } catch (error) {
        console.warn('[C204 d] provider posters not read:', error);
    }
    return posters;
}
