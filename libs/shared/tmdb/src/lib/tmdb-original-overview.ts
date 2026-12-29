import type { TmdbDetails } from './tmdb.types';

/** A title's page as TMDB sends it with `translations` appended. */
export type TmdbDetailsWithTranslations<T extends TmdbDetails> = T & {
    translations?: {
        translations?: {
            iso_639_1?: string;
            iso_3166_1?: string;
            data?: { overview?: string };
        }[];
    };
};

/** The region TMDB answers for when a page is asked in a language alone. */
const OWN_REGIONS = new Map([
    ['en', 'US'],
    ['es', 'ES'],
    ['ja', 'JP'],
    ['ko', 'KR'],
]);

/**
 * 5-TMDB-ENCORE-DEUX-DEMANDES-F1: the overview of the title's own language
 * when the app's has none, so the sheet no longer waits for a second page.
 * The translations themselves (5 KB in the middle, 16 KB at most) are dropped,
 * never kept.
 *
 * Taken only where it is the very text the title's own page gives: the one of
 * the region TMDB answers for. Another region alone is not (a Spanish series
 * told outside Spain has no overview on its own page, and the provider's then
 * shows): the overview stays empty, and that page is asked as before. For a
 * title of the app's own language, that region's text is this very page's.
 */
export function withOriginalOverview<T extends TmdbDetails>(
    answer: TmdbDetailsWithTranslations<T>
): T {
    if (!answer || typeof answer !== 'object') return answer;
    const { translations, ...rest } = answer;
    const page = rest as unknown as T;
    const all = translations?.translations;
    if (!Array.isArray(all) || page.overview?.trim()) return page;
    const original = page.original_language?.trim().toLowerCase();
    const region = OWN_REGIONS.get(original ?? '');
    const own =
        region &&
        all.find(
            (entry) =>
                entry.iso_639_1 === original &&
                entry.iso_3166_1 === region &&
                entry.data?.overview?.trim()
        );
    return own
        ? {
              ...page,
              overview: own.data?.overview,
              aurora_original_overview: true,
          }
        : page;
}
