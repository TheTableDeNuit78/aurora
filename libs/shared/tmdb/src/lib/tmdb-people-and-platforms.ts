import type { TmdbApiClient } from './tmdb-api-client';
import type {
    TmdbPersonSearchResult,
    TmdbPlatformRow,
    TmdbSearchResponse,
} from './tmdb.types';

/*
 * What the search and the platforms' page ask TMDB, in an entry of its own
 * (`@iptvnator/shared/tmdb/people-and-platforms`): the client is part of
 * startup, these are not.
 */

/** The people of a name typed in the search (idea 116). */
export async function searchPerson(
    api: TmdbApiClient,
    query: string,
    language: string,
    apiKey: string
): Promise<TmdbPersonSearchResult[]> {
    const response = await api.request<{
        results?: TmdbPersonSearchResult[];
    }>('/search/person', { query, language }, apiKey);
    return response.results ?? [];
}

/** Idea 65: the platforms TMDB knows in one country (JustWatch's data). */
export async function getPlatforms(
    api: TmdbApiClient,
    mediaType: 'movie' | 'tv',
    region: string,
    language: string,
    apiKey: string
): Promise<TmdbPlatformRow[]> {
    const response = await api.request<{ results?: TmdbPlatformRow[] }>(
        `/watch/providers/${mediaType}`,
        { language, watch_region: region },
        apiKey
    );
    return response.results ?? [];
}

/**
 * One page (20) of what a platform has in one country, the most popular
 * first. `providers`: TMDB's ids for it, any of them.
 */
export async function getPlatformTitles(
    api: TmdbApiClient,
    mediaType: 'movie' | 'tv',
    asked: {
        readonly providers: readonly number[];
        readonly region: string;
        readonly page: number;
    },
    language: string,
    apiKey: string
): Promise<TmdbSearchResponse> {
    return api.request<TmdbSearchResponse>(
        `/discover/${mediaType}`,
        {
            language,
            sort_by: 'popularity.desc',
            watch_region: asked.region,
            with_watch_providers: asked.providers.join('|'),
            page: String(asked.page),
        },
        apiKey
    );
}
