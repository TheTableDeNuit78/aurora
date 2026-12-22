import type { TmdbMediaType } from '@iptvnator/shared/interfaces';
import { isTmdbNotFound, type TmdbApiClient } from './tmdb-api-client';
import type { TmdbSearchResult } from './tmdb.types';

// What a card's name asks of TMDB (`resolveCardTitle`): a search, a film's
// posters, a page by its number.

export function searchIn(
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

/** One card's searches. */
export type CardSearch = (
    searched: string,
    language: string
) => Promise<TmdbSearchResult[]>;

/** Each search is sent once in each language, however many tries read it. */
export function searchedOnce(
    api: Pick<TmdbApiClient, 'searchMovie' | 'searchTv'>,
    apiKey: string,
    mediaType: TmdbMediaType
): CardSearch {
    const asked = new Map<string, Promise<TmdbSearchResult[]>>();
    return (searched, language) => {
        const key = `${language}|${searched}`;
        let answer = asked.get(key);
        if (!answer) {
            answer = searchIn(api, apiKey, mediaType, searched, language);
            asked.set(key, answer);
        }
        return answer;
    };
}

/**
 * The candidate that keeps the provider's poster file among every poster TMDB
 * keeps for it — each asked once —, and it alone; null otherwise. A candidate
 * TMDB no longer knows (404) keeps none; any other error goes up.
 */
export async function posterOwner(
    api: Pick<TmdbApiClient, 'getPosterFiles'>,
    apiKey: string,
    mediaType: TmdbMediaType,
    candidates: TmdbSearchResult[],
    posterFile: string
): Promise<TmdbSearchResult | null> {
    const owners: TmdbSearchResult[] = [];
    for (const candidate of candidates) {
        let files: string[];
        try {
            files = await api.getPosterFiles(mediaType, candidate.id, apiKey);
        } catch (error) {
            if (isTmdbNotFound(error)) continue;
            throw error;
        }
        if (files.includes(posterFile)) owners.push(candidate);
    }
    return owners.length === 1 ? owners[0] : null;
}

/** Optional, as `NamesakeFileApi`: a client without it has no page to give. */
export type NumberApi = Partial<
    Pick<TmdbApiClient, 'getMovieSummary' | 'getTvAiring'>
>;

/**
 * The page of one film or show in one language, nothing appended; null for a
 * number TMDB no longer knows (404). Any other error goes up to the caller.
 */
export async function pageByNumber(
    api: NumberApi,
    apiKey: string,
    language: string,
    mediaType: TmdbMediaType,
    tmdbId: number
): Promise<TmdbSearchResult | null> {
    try {
        const page =
            mediaType === 'movie'
                ? await api.getMovieSummary?.(tmdbId, language, apiKey)
                : await api.getTvAiring?.(tmdbId, language, apiKey);
        return page ? { ...page, id: tmdbId } : null;
    } catch (error) {
        if (isTmdbNotFound(error)) return null;
        throw error;
    }
}
