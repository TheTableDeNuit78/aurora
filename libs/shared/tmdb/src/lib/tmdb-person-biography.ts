import type { TmdbPersonWithBiography } from './tmdb-person';
import type { TmdbPersonDetails } from './tmdb.types';

/** A person as TMDB sends them with `translations` appended. */
export type TmdbPersonWithTranslations = TmdbPersonDetails & {
    translations?: {
        translations?: {
            iso_639_1?: string;
            iso_3166_1?: string;
            data?: { biography?: string };
        }[];
    };
};

/**
 * 5-TMDB-UNE-SEULE-DEMANDE-F6: what comes with a person's page. Their
 * biography in every language too, when the app's is not English: TMDB often
 * has none in it, and the whole page waited for a second request.
 */
export function personAppends(language: string): string {
    return /^en(-|$)/i.test(language)
        ? 'combined_credits'
        : 'combined_credits,translations';
}

/**
 * The English biography when the app's language has none, marked as the
 * person client marks the one it asks for (`TmdbPersonWithBiography`); the
 * translations themselves are dropped, never kept. An answer without them
 * is left as it is: the client then asks for the English one, as before.
 */
export function withEnglishBiography(
    answer: TmdbPersonWithTranslations
): TmdbPersonWithBiography {
    const { translations, ...person } = answer;
    const all = translations?.translations;
    if (
        !Array.isArray(all) ||
        typeof person.biography !== 'string' ||
        person.biography.trim()
    ) {
        return person;
    }
    const english = all.filter(
        (entry) => entry.iso_639_1 === 'en' && entry.data?.biography?.trim()
    );
    const biography =
        (english.find((entry) => entry.iso_3166_1 === 'US') ?? english[0])?.data
            ?.biography ?? '';
    return {
        ...person,
        ...(biography ? { biography } : {}),
        aurora_biography_language: biography ? 'en' : '',
    };
}
