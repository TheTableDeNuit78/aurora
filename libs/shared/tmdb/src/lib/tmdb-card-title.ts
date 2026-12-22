import {
    providerTitleDisplay,
    releaseTagYear,
    sameTitleLetters,
    titleReadableBeside,
    type TmdbMediaType,
} from '@iptvnator/shared/interfaces';
import { isTmdbNotFound, type TmdbApiClient } from './tmdb-api-client';
import { loadTmdbMatcher } from './tmdb-matcher-loader';
import type { TmdbSearchResult } from './tmdb.types';

type TmdbMatcher = Awaited<ReturnType<typeof loadTmdbMatcher>>;

/** What TMDB said of one provider title, in one language. */
export interface CardTitleVerdict {
    /** The confident match, or null when TMDB has none. */
    readonly tmdbId: number | null;
    /**
     * TMDB's name in that language when the card should wear it: readable
     * beside the provider's name, and not the provider's words again. Null
     * otherwise, the match kept all the same (no new search for a week).
     */
    readonly title: string | null;
    /**
     * C161 c: the match's poster file in that language (« /abc.jpg »), null
     * when TMDB has none; absent for a miss.
     */
    readonly poster?: string | null;
}

/**
 * C144 a (Hugo, 25 Nov 2026 at 16:01 and 16:22): the name a card shows in
 * the app's language, « L'Odyssée » for « FR - The Odyssey (2026) ».
 *
 * The same confident match as the sheet (`pickConfidentMatch`: the same title,
 * on TMDB's name or its original one, the year read from the provider's name,
 * one candidate left in the best year tier), searched in that language only:
 * TMDB then answers with its name in that language, or with the original one
 * when it has none, which the provider's own words then rule out. Each variant
 * of the name is tried in turn, as `TmdbIdResolver.resolveBySearch` does.
 * A TMDB error goes up to the caller, whose pass decides to wait or stop.
 * C161 c: the match's poster is kept beside its name.
 *
 * S2-17: the year is the provider's release tag (« (2020) »), never one of the
 * name's words (« Wonder Woman 1984 », « Paris Police 1910 »); namesakes left
 * in the best year tier are parted by the provider's poster when it is TMDB's
 * own file (`tmdbPosterFile`) — in this language, else once in English
 * (`partedByPosterElsewhere`) —, else none is taken.
 */
export async function resolveCardTitle(
    api: Pick<TmdbApiClient, 'searchMovie' | 'searchTv'>,
    apiKey: string,
    language: string,
    mediaType: TmdbMediaType,
    providerTitle: string,
    providerPoster?: string | null
): Promise<CardTitleVerdict> {
    const { buildSearchTitleVariants, pickConfidentMatch, tmdbPosterFile } =
        await loadTmdbMatcher();
    const year = releaseTagYear(providerTitle);
    const posterFile = tmdbPosterFile(providerPoster);
    for (const variant of buildSearchTitleVariants(providerTitle)) {
        const results =
            mediaType === 'movie'
                ? await api.searchMovie(variant.query, null, language, apiKey)
                : await api.searchTv(variant.query, null, language, apiKey);
        const query = { title: variant.normalized, year, posterFile };
        const match =
            pickConfidentMatch(results, query, mediaType) ??
            (posterFile
                ? await partedByPosterElsewhere(
                      api,
                      apiKey,
                      mediaType,
                      variant.query,
                      results,
                      { ...query, posterFile },
                      pickConfidentMatch
                  )
                : null);
        if (!match) continue;
        return matched(
            match.id,
            mediaType === 'movie' ? match.title : match.name,
            match.poster_path,
            providerTitle
        );
    }
    return { tmdbId: null, title: null };
}

/**
 * S2-17-affiche-en: the language TMDB is asked once more in when namesakes
 * stay tied — its posters are those providers most often copy.
 */
export const CARD_TITLE_POSTER_LANGUAGE = 'en-US';

/**
 * S2-17-affiche-en (measured on a copy of Hugo's profile, 29 Nov 2026: 280
 * names): TMDB answers each language with its own poster, so a provider that
 * copied TMDB's English poster parts no French namesakes. Only when a poster
 * would part them (they are tied in the best year tier) and the provider's is
 * none of their French ones, the same search is asked once in English; the
 * namesake whose English poster is the provider's — and it alone — is the
 * match, its French name and poster kept. Never otherwise: no request more.
 */
async function partedByPosterElsewhere(
    api: Pick<TmdbApiClient, 'searchMovie' | 'searchTv'>,
    apiKey: string,
    mediaType: TmdbMediaType,
    searched: string,
    results: TmdbSearchResult[],
    query: { title: string; year: number | null; posterFile: string },
    pickConfidentMatch: TmdbMatcher['pickConfidentMatch']
): Promise<TmdbSearchResult | null> {
    // A tie a poster would part, whatever posters TMDB gave in this language
    // (a namesake may have none): each candidate wears a mark of its own.
    const marked = results.map((candidate) => ({
        ...candidate,
        poster_path: `#tie-${candidate.id}`,
    }));
    const tied = marked.some(
        (candidate) =>
            pickConfidentMatch(
                marked,
                { ...query, posterFile: candidate.poster_path },
                mediaType
            )?.id === candidate.id
    );
    if (!tied) return null;
    const elsewhere =
        mediaType === 'movie'
            ? await api.searchMovie(
                  searched,
                  null,
                  CARD_TITLE_POSTER_LANGUAGE,
                  apiKey
              )
            : await api.searchTv(
                  searched,
                  null,
                  CARD_TITLE_POSTER_LANGUAGE,
                  apiKey
              );
    const posterById = new Map(
        elsewhere.map((candidate) => [candidate.id, candidate.poster_path])
    );
    const relabelled = results.map((candidate) => ({
        ...candidate,
        poster_path: posterById.get(candidate.id) ?? null,
    }));
    const match = pickConfidentMatch(relabelled, query, mediaType);
    return match
        ? (results.find((candidate) => candidate.id === match.id) ?? null)
        : null;
}

/**
 * C161 c (Hugo, 28 Nov 2026 at 01:30: « 161 C »): a title matched before its
 * poster was kept is asked once by its TMDB number — its name and its poster
 * in that language, nothing appended. A number TMDB no longer knows (404) is
 * a miss; any other error goes up to the caller, as a search's.
 */
export async function resolveCardTitleById(
    api: Pick<TmdbApiClient, 'getMovieSummary' | 'getTvAiring'>,
    apiKey: string,
    language: string,
    mediaType: TmdbMediaType,
    tmdbId: number,
    providerTitle: string
): Promise<CardTitleVerdict> {
    try {
        if (mediaType === 'movie') {
            const movie = await api.getMovieSummary(tmdbId, language, apiKey);
            return matched(
                tmdbId,
                movie.title,
                movie.poster_path,
                providerTitle
            );
        }
        const show = await api.getTvAiring(tmdbId, language, apiKey);
        return matched(tmdbId, show.name, show.poster_path, providerTitle);
    } catch (error) {
        if (isTmdbNotFound(error)) return { tmdbId: null, title: null };
        throw error;
    }
}

function matched(
    tmdbId: number,
    named: string | undefined,
    poster: string | null | undefined,
    providerTitle: string
): CardTitleVerdict {
    return {
        tmdbId,
        title: shownName(named?.trim(), providerTitle),
        poster: poster?.trim() || null,
    };
}

function shownName(
    named: string | undefined,
    providerTitle: string
): string | null {
    if (!named || !titleReadableBeside(named, providerTitle)) return null;
    return sameTitleLetters(named, providerTitleDisplay(providerTitle).name)
        ? null
        : named;
}
