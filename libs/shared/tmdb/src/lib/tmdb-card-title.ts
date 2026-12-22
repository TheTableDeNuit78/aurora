import {
    providerTitleDisplay,
    releaseTagYear,
    sameTitleLetters,
    titleReadableBeside,
    withoutDirectionMarks,
    type TmdbMediaType,
} from '@iptvnator/shared/interfaces';
import { isTmdbNotFound, type TmdbApiClient } from './tmdb-api-client';
import {
    MAX_NAMESAKES_ASKED,
    sheetParting,
    type NamesakeFileApi,
    type ProviderSheetRead,
} from './tmdb-card-title-sheet';
import { loadTmdbMatcher } from './tmdb-matcher-loader';
import { providerTitlePart } from './tmdb-title-parts';
import type { TmdbSearchResult } from './tmdb.types';

export type { ProviderSheetRead } from './tmdb-card-title-sheet';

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
    /**
     * C320 b: the match's original title (`original_title`, `original_name`),
     * from the same answer, only when it adds a name to search by — readable
     * beside the provider's name, neither its letters nor the worn name's;
     * absent otherwise, and for a miss. Never worn by a card.
     */
    readonly original?: string;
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
 *
 * 3B-TITRES-TMDB: only once every variant missed — so no name found before
 * changes —, two more tries: namesakes still tied are parted by every
 * poster TMDB keeps for each (`partedByEveryPoster`: « Silo », « Verity »),
 * then a variant no French candidate spells is asked in English
 * (`foundInEnglish`: « Battle of Oslo », « La Bataille d'Oslo » in French).
 *
 * C204 c: a film's namesakes tied in the best year tier are first parted by
 * its provider's sheet (`providerSheet`, asked then and once: `sheetParting`),
 * before any poster; the posters part them only when the sheet does not.
 */
export async function resolveCardTitle(
    api: Pick<TmdbApiClient, 'searchMovie' | 'searchTv' | 'getPosterFiles'> &
        NamesakeFileApi,
    apiKey: string,
    language: string,
    mediaType: TmdbMediaType,
    providerTitle: string,
    providerPoster?: string | null,
    providerSheet?: ProviderSheetRead
): Promise<CardTitleVerdict> {
    const { buildSearchTitleVariants, pickConfidentMatch, tmdbPosterFile } =
        await loadTmdbMatcher();
    const year = releaseTagYear(providerTitle);
    const posterFile = tmdbPosterFile(providerPoster);
    const bySheet =
        mediaType === 'movie' && providerSheet
            ? sheetParting(api, apiKey, providerSheet, providerPoster)
            : null;
    const missed: Missed[] = [];
    const found = (match: TmdbSearchResult) =>
        matched(
            match.id,
            mediaType === 'movie' ? match.title : match.name,
            match.poster_path,
            providerTitle,
            mediaType === 'movie' ? match.original_title : match.original_name
        );
    for (const variant of buildSearchTitleVariants(providerTitle)) {
        const results = await searchIn(
            api,
            apiKey,
            mediaType,
            variant.query,
            language
        );
        const query = { title: variant.normalized, year, posterFile };
        const match =
            pickConfidentMatch(results, query, mediaType) ??
            (bySheet ? await bySheet(results, query) : null) ??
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
        if (match) return found(match);
        missed.push({ searched: variant.query, results, query });
    }
    if (posterFile) {
        for (const miss of missed) {
            const match = await partedByEveryPoster(
                api,
                apiKey,
                mediaType,
                miss.results,
                { ...miss.query, posterFile },
                pickConfidentMatch
            );
            if (match) return found(match);
        }
    }
    for (const miss of missed) {
        const match = await foundInEnglish(
            api,
            apiKey,
            mediaType,
            miss,
            pickConfidentMatch
        );
        if (match) return found(match);
    }
    return { tmdbId: null, title: null };
}

/** One variant searched in vain, kept for the tries that follow. */
interface Missed {
    readonly searched: string;
    readonly results: TmdbSearchResult[];
    readonly query: {
        title: string;
        year: number | null;
        posterFile: string | null;
    };
}

function searchIn(
    api: Pick<TmdbApiClient, 'searchMovie' | 'searchTv'>,
    apiKey: string,
    mediaType: TmdbMediaType,
    searched: string,
    language: string
): Promise<TmdbSearchResult[]> {
    return mediaType === 'movie'
        ? api.searchMovie(searched, null, language, apiKey)
        : api.searchTv(searched, null, language, apiKey);
}

/**
 * The candidates the match would take if a poster told it which: each
 * wears a mark of its own (a namesake may have no poster). With the year,
 * those tied in the best year tier; without it, every one of the same title.
 */
function namesakes(
    results: TmdbSearchResult[],
    query: { title: string; year: number | null },
    mediaType: TmdbMediaType,
    pickConfidentMatch: TmdbMatcher['pickConfidentMatch']
): TmdbSearchResult[] {
    const marked = results.map((candidate) => ({
        ...candidate,
        poster_path: `#tie-${candidate.id}`,
    }));
    return results.filter(
        (candidate, index) =>
            pickConfidentMatch(
                marked,
                { ...query, posterFile: marked[index].poster_path },
                mediaType
            )?.id === candidate.id
    );
}

/**
 * 3B-TITRES-TMDB (measured on the 1 988 names Hugo's pass missed, 3 Dec
 * 2026: 268 parted, never two namesakes keeping the same file): a
 * provider's poster is often neither TMDB's French nor its main English one
 * but another file TMDB keeps (« Silo », « Verity », « Sugar »). Namesakes
 * still tied are asked for all their posters, each once; the one that keeps
 * the provider's file — and it alone — is the match. A namesake TMDB no
 * longer knows (404) keeps none; a tie wider than 8 (1 of the 268) is left
 * (`MAX_NAMESAKES_ASKED`).
 */
async function partedByEveryPoster(
    api: Pick<TmdbApiClient, 'getPosterFiles'>,
    apiKey: string,
    mediaType: TmdbMediaType,
    results: TmdbSearchResult[],
    query: { title: string; year: number | null; posterFile: string },
    pickConfidentMatch: TmdbMatcher['pickConfidentMatch']
): Promise<TmdbSearchResult | null> {
    const tied = namesakes(results, query, mediaType, pickConfidentMatch);
    if (tied.length < 2 || tied.length > MAX_NAMESAKES_ASKED) return null;
    const owners: TmdbSearchResult[] = [];
    for (const candidate of tied) {
        let files: string[];
        try {
            files = await api.getPosterFiles(mediaType, candidate.id, apiKey);
        } catch (error) {
            if (isTmdbNotFound(error)) continue;
            throw error;
        }
        if (files.includes(query.posterFile)) owners.push(candidate);
    }
    return owners.length === 1 ? owners[0] : null;
}

/**
 * 3B-TITRES-TMDB (871 of the 1 988 names, 41 read by hand, all right): a
 * name no French candidate spells — TMDB answers in
 * French with its French title and an original in another language
 * (« Battle of Oslo »: « La Bataille d'Oslo », « Blücher ») — is asked once
 * in English, under the same confident match. The namesake found wears its
 * French name and poster, from the French answer; one the French answer
 * lacks is not taken (never an English name on a French card).
 */
async function foundInEnglish(
    api: Pick<TmdbApiClient, 'searchMovie' | 'searchTv'>,
    apiKey: string,
    mediaType: TmdbMediaType,
    miss: Missed,
    pickConfidentMatch: TmdbMatcher['pickConfidentMatch']
): Promise<TmdbSearchResult | null> {
    const spelled = namesakes(
        miss.results,
        { title: miss.query.title, year: null },
        mediaType,
        pickConfidentMatch
    );
    if (spelled.length > 0) return null;
    const english = await searchIn(
        api,
        apiKey,
        mediaType,
        miss.searched,
        CARD_TITLE_POSTER_LANGUAGE
    );
    const match = pickConfidentMatch(english, miss.query, mediaType);
    return match
        ? (miss.results.find((candidate) => candidate.id === match.id) ?? null)
        : null;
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
    // A tie a poster would part, whatever posters TMDB gave in this language.
    if (namesakes(results, query, mediaType, pickConfidentMatch).length === 0)
        return null;
    const elsewhere = await searchIn(
        api,
        apiKey,
        mediaType,
        searched,
        CARD_TITLE_POSTER_LANGUAGE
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
                providerTitle,
                movie.original_title
            );
        }
        const show = await api.getTvAiring(tmdbId, language, apiKey);
        return matched(
            tmdbId,
            show.name,
            show.poster_path,
            providerTitle,
            show.original_name
        );
    } catch (error) {
        if (isTmdbNotFound(error)) return { tmdbId: null, title: null };
        throw error;
    }
}

/**
 * 3B-P1P2-RECHERCHE: a part of a film (« FR - L'Odyssée du loup (2019) p1 »)
 * is judged as the whole film's name — TMDB's name, then its original, against
 * the provider's words without the mark — and the name it wears keeps the
 * mark, in capitals (« L'Odyssée du loup P1 »): the two parts never wear the
 * same name. No name to wear stays none: the card keeps the provider's, mark
 * and all.
 */
function matched(
    tmdbId: number,
    named: string | undefined,
    poster: string | null | undefined,
    providerTitle: string,
    original: string | undefined
): CardTitleVerdict {
    const { bare, part } = providerTitlePart(providerTitle);
    const title = shownName(named?.trim(), bare);
    const searched = searchedOriginal(original, bare, title);
    return {
        tmdbId,
        title: title && part ? `${title} ${part}` : title,
        poster: poster?.trim() || null,
        ...(searched ? { original: searched } : {}),
    };
}

/**
 * C320 b: TMDB's original title, without its invisible marks, when the search
 * learns a name from it: the provider's name and the worn one are already
 * searched, a script the provider's name does not use is not typed.
 */
function searchedOriginal(
    original: string | undefined,
    providerTitle: string,
    worn: string | null
): string | null {
    const name = withoutDirectionMarks(original ?? '');
    if (!shownName(name, providerTitle)) return null;
    return worn && sameTitleLetters(name, worn) ? null : name;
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
