import {
    classifyTitleLanguage,
    providerTitleDisplay,
    type TmdbMediaType,
} from '@iptvnator/shared/interfaces';
import type { CardSearch } from './tmdb-card-title-search';
import type { loadTmdbMatcher } from './tmdb-matcher-loader';
import type { TmdbSearchResult } from './tmdb.types';

/**
 * 3R-AUSSI-EN-FRANCAIS-TITRE-TMDB (Hugo, 20 Dec 2026 at 01:55: « voir si on
 * peut pas mettre un titre français avec le TMDB »): a film of another language
 * heard in French is listed under that language's name — « DE - Gipfel der
 * Götter (2021) », « ES - El conde de Montecristo (2024) » — that TMDB's
 * French and English answers spell nowhere. Measured that night on the 729
 * names of Hugo's profile heard in French: 373 had no match, 300 of them are
 * found by the same search in the title's own language, and the provider's
 * poster is the match's in 292 of the 295 that have one.
 */

const ENGLISH = 'en-US';

/**
 * The languages TMDB is asked in for a provider's label, the likeliest first.
 * The providers' Arabic and Albanian shelves write most names in English. Any
 * other label (« NF », « EN »): English alone.
 */
const LABEL_LANGUAGES: Readonly<Record<string, readonly string[]>> = {
    AL: [ENGLISH, 'sq-AL'],
    AR: [ENGLISH, 'ar-SA'],
    BG: ['bg-BG', ENGLISH],
    BR: ['pt-BR', 'pt-PT', ENGLISH],
    DE: ['de-DE', ENGLISH],
    DK: ['da-DK', ENGLISH],
    ES: ['es-ES', 'es-MX', ENGLISH],
    ESP: ['es-ES', 'es-MX', ENGLISH],
    EX: ['hr-HR', 'sr-RS', ENGLISH],
    EXYU: ['hr-HR', 'sr-RS', ENGLISH],
    GR: ['el-GR', ENGLISH],
    HU: ['hu-HU', ENGLISH],
    IT: ['it-IT', ENGLISH],
    ITA: ['it-IT', ENGLISH],
    LAT: ['es-MX', 'es-ES', ENGLISH],
    NL: ['nl-NL', ENGLISH],
    PL: ['pl-PL', ENGLISH],
    PT: ['pt-PT', 'pt-BR', ENGLISH],
    RO: ['ro-RO', ENGLISH],
    RU: ['ru-RU', ENGLISH],
    SC: ['sv-SE', 'da-DK', 'no-NO', ENGLISH],
    SE: ['sv-SE', ENGLISH],
    SW: ['sv-SE', ENGLISH],
    TR: ['tr-TR', ENGLISH],
    TUR: ['tr-TR', ENGLISH],
};

/**
 * The languages to ask a title of another language in; null for a title
 * labelled in French, or not labelled: its search stays what it was.
 */
export function titleLanguagesAbroad(
    providerTitle: string
): readonly string[] | null {
    const { language } = providerTitleDisplay(providerTitle);
    if (!language || classifyTitleLanguage(providerTitle) === 'french-tagged')
        return null;
    return LABEL_LANGUAGES[language] ?? [ENGLISH];
}

/**
 * Whether TMDB names this film in `language`. Without a translation it answers
 * with the original title and no synopsis: « DE - Die Kinder aus der
 * Silberstraße » would turn into « Børnene fra Sølvgade » (105 of the 963 names
 * found for 1 500 misses, 20 Dec 2026). « La casa de papel », whose French
 * page has its synopsis, is its French name.
 */
export function namedInLanguage(
    page: TmdbSearchResult,
    mediaType: TmdbMediaType,
    language: string
): boolean {
    const translated =
        mediaType === 'movie'
            ? page.title !== page.original_title
            : page.name !== page.original_name;
    return (
        translated ||
        !!page.overview?.trim() ||
        page.original_language === language.slice(0, 2)
    );
}

/** What these searches borrow from the card's own (`resolveCardTitle`). */
export interface SearchAbroad {
    readonly languages: readonly string[];
    /** The language the card's name is read in. */
    readonly cardLanguage: string;
    readonly mediaType: TmdbMediaType;
    readonly search: CardSearch;
    /** A match's page in that language: from its answer, else by its number. */
    readonly pageOf: (
        match: TmdbSearchResult,
        answered: readonly TmdbSearchResult[]
    ) => Promise<TmdbSearchResult | null>;
    /** The one candidate that keeps the provider's file among its posters. */
    readonly posterOwner: (
        candidates: TmdbSearchResult[]
    ) => Promise<TmdbSearchResult | null>;
    readonly matcher: Pick<
        Awaited<ReturnType<typeof loadTmdbMatcher>>,
        'pickConfidentMatch' | 'resultYear'
    >;
}

interface Query {
    readonly title: string;
    readonly year: number | null;
    readonly posterFile: string | null;
}

/**
 * The same confident match as in French, on the names TMDB answers abroad: its
 * page in the card's language (`answered`: what TMDB said of the name in it).
 * A film without such a page is not taken: it has no French name to give, and
 * is often another one (« HU - The Tiger (2025) » is not the film without a vote
 * TMDB lists under these words). The provider's poster may still name it.
 */
export async function confidentAbroad(
    abroad: SearchAbroad,
    searched: string,
    answered: readonly TmdbSearchResult[],
    query: Query
): Promise<TmdbSearchResult | null> {
    const refused = new Set<number>();
    for (const language of abroad.languages) {
        const match = abroad.matcher.pickConfidentMatch(
            await abroad.search(searched, language),
            query,
            abroad.mediaType
        );
        if (!match || refused.has(match.id)) continue;
        const page = await abroad.pageOf(match, answered);
        if (
            page &&
            namedInLanguage(page, abroad.mediaType, abroad.cardLanguage)
        )
            return page;
        refused.add(match.id);
    }
    return null;
}

/** Candidates whose posters are asked at most, one TMDB request each. */
const MAX_POSTERS_ASKED = 8;

/**
 * The film the provider took its poster from, among all that TMDB answers for
 * the name: one image belongs to one film, whatever each is called (« AL -
 * Serial Killer 1 (2014) » is « L'Affaire SK1 »). First the poster TMDB shows in
 * each language, which costs no other request; then every poster kept by
 * the candidates of that year — by all of them when the name tells none.
 * Its page in the card's language, as `confidentAbroad`.
 */
export async function posterOwnerAbroad(
    abroad: SearchAbroad,
    searched: string,
    answered: readonly TmdbSearchResult[],
    query: Query & { readonly posterFile: string }
): Promise<TmdbSearchResult | null> {
    const shows = (candidate: TmdbSearchResult) =>
        candidate.poster_path === query.posterFile;
    const seen = new Map(
        answered.map((candidate) => [candidate.id, candidate])
    );
    const shown = answered.find(shows);
    if (shown) return shown;
    for (const language of abroad.languages) {
        const results = await abroad.search(searched, language);
        const owner = results.find(shows);
        if (owner) return abroad.pageOf(owner, answered);
        for (const candidate of results)
            if (!seen.has(candidate.id)) seen.set(candidate.id, candidate);
    }
    const asked = [...seen.values()].filter((candidate) => {
        if (query.year === null) return true;
        const year = abroad.matcher.resultYear(candidate, abroad.mediaType);
        return year !== null && Math.abs(year - query.year) <= 1;
    });
    if (asked.length === 0 || asked.length > MAX_POSTERS_ASKED) return null;
    const owner = await abroad.posterOwner(asked);
    return owner && abroad.pageOf(owner, answered);
}
