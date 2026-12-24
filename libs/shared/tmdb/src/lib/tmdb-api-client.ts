import { TMDB_API_BASE_URL } from './tmdb-config';
import { videoLanguages, withShownVideos } from './tmdb-language-fallback';
import {
    type TmdbDetailsWithTranslations,
    withOriginalOverview,
} from './tmdb-original-overview';
import type { TmdbPersonWithBiography } from './tmdb-person';
import {
    personAppends,
    type TmdbPersonWithTranslations,
    withEnglishBiography,
} from './tmdb-person-biography';
import { type TmdbRelay, tmdbRelay } from './tmdb-relay';
import {
    type TmdbDetailsWithImages,
    withTextlessBackdrop,
} from './tmdb-textless-backdrop';
import {
    TmdbCollectionResponse,
    TmdbDetails,
    TmdbMovieDetails,
    TmdbPersonDetails,
    TmdbSearchResponse,
    TmdbSearchResult,
    TmdbSeasonDetails,
    TmdbTvDetails,
} from './tmdb.types';

/**
 * Thin TMDB v3 API client. Uses `fetch` directly — TMDB supports CORS, so
 * both the Electron renderer and the PWA can call it without a proxy.
 * Supports classic v3 keys (query param) and v4 read tokens (Bearer).
 */
/**
 * A non-2xx TMDB response. Carries the status so callers can tell a
 * definitive verdict (404 — this id does not exist) apart from a
 * transient one (401/429/5xx, offline), which must stay retryable.
 */
export class TmdbApiError extends Error {
    constructor(
        readonly status: number,
        statusText = ''
    ) {
        super(`TMDB request failed: ${status} ${statusText}`.trim());
        this.name = 'TmdbApiError';
    }
}

export function isTmdbNotFound(error: unknown): boolean {
    return error instanceof TmdbApiError && error.status === 404;
}

export class TmdbApiClient {
    constructor(private readonly signal?: AbortSignal) {}
    async searchMovie(
        query: string,
        year: number | null,
        language: string,
        apiKey: string
    ): Promise<TmdbSearchResult[]> {
        const response = await this.request<TmdbSearchResponse>(
            '/search/movie',
            {
                query,
                language,
                ...(year !== null ? { year: String(year) } : {}),
            },
            apiKey
        );
        return response.results ?? [];
    }

    async searchTv(
        query: string,
        year: number | null,
        language: string,
        apiKey: string
    ): Promise<TmdbSearchResult[]> {
        const response = await this.request<TmdbSearchResponse>(
            '/search/tv',
            {
                query,
                language,
                ...(year !== null ? { first_air_date_year: String(year) } : {}),
            },
            apiKey
        );
        return response.results ?? [];
    }

    /** `original`: the second page of a title, see `detailsPage`. */
    async getMovieDetails(
        tmdbId: number,
        language: string,
        apiKey: string,
        original = false
    ): Promise<TmdbMovieDetails> {
        return this.detailsPage<TmdbMovieDetails>(
            `/movie/${tmdbId}`,
            'credits,videos,recommendations,release_dates,images',
            language,
            apiKey,
            original
        );
    }

    /** `original`: the second page of a title, see `detailsPage`. */
    async getTvDetails(
        tmdbId: number,
        language: string,
        apiKey: string,
        original = false
    ): Promise<TmdbTvDetails> {
        return this.detailsPage<TmdbTvDetails>(
            `/tv/${tmdbId}`,
            // aggregate_credits spans the whole run; plain `credits` on
            // a TV id is documented as the LATEST SEASON only, so both
            // are needed to reconstruct the real cast (see tmdb-merge)
            'credits,aggregate_credits,videos,recommendations,content_ratings,images',
            language,
            apiKey,
            original
        );
    }

    /**
     * A title's page. In the app's language it brings the trailers and the
     * overview of the original one too. The `original` page is asked only
     * when that could not settle them (`detailsFallbackLanguage`): without a
     * list of languages nor translations, and shown as it comes.
     */
    private async detailsPage<T extends TmdbDetails>(
        path: string,
        append: string,
        language: string,
        apiKey: string,
        original: boolean
    ): Promise<T> {
        const details = withTextlessBackdrop(
            await this.request<
                TmdbDetailsWithImages<TmdbDetailsWithTranslations<T>>
            >(
                path,
                {
                    language,
                    append_to_response: original
                        ? append
                        : `${append},translations`,
                    // Only the images with no text on them ("null" language).
                    include_image_language: 'null',
                    ...(original
                        ? {}
                        : { include_video_language: videoLanguages(language) }),
                },
                apiKey
            )
        );
        return original
            ? details
            : withShownVideos(withOriginalOverview<T>(details), language);
    }

    /**
     * C204 c: a film with its credits, nothing else appended — its directors
     * and its runtime, what parts namesakes a provider's sheet describes, for
     * the French-names pass (`partNamesakes`). Neither depends on a language.
     */
    async getMovieWithCredits(
        tmdbId: number,
        apiKey: string
    ): Promise<TmdbMovieDetails> {
        return this.request<TmdbMovieDetails>(
            `/movie/${tmdbId}`,
            { append_to_response: 'credits' },
            apiKey
        );
    }

    /**
     * A film alone, nothing appended (C161 c, Hugo, 28 Nov 2026 at 01:30:
     * « 161 C »): its name and its poster in one language, for a card the
     * French-names pass matched before its poster was kept — the series'
     * twin is `getTvAiring`.
     */
    async getMovieSummary(
        tmdbId: number,
        language: string,
        apiKey: string
    ): Promise<TmdbMovieDetails> {
        return this.request<TmdbMovieDetails>(
            `/movie/${tmdbId}`,
            { language },
            apiKey
        );
    }

    /**
     * A show alone, nothing appended: its next episode and its countries
     * for the series sheet, asked far more often than the full details are
     * (idea 9).
     */
    async getTvAiring(
        tmdbId: number,
        language: string,
        apiKey: string
    ): Promise<TmdbTvDetails> {
        return this.request<TmdbTvDetails>(
            `/tv/${tmdbId}`,
            { language },
            apiKey
        );
    }

    /**
     * 3B-TITRES-TMDB: every poster file TMDB keeps for one title, in every
     * language (« /abc.jpg ») — no language asked, so none is left out. The
     * card names' pass reads it only to part namesakes by a provider's poster.
     */
    async getPosterFiles(
        mediaType: 'movie' | 'tv',
        tmdbId: number,
        apiKey: string
    ): Promise<string[]> {
        const response = await this.request<{
            posters?: { file_path?: string | null }[];
        }>(`/${mediaType}/${tmdbId}/images`, {}, apiKey);
        return (response.posters ?? [])
            .map((poster) => poster.file_path ?? '')
            .filter((file) => file !== '');
    }

    /** A saga and its films (idea 20): « Saga — … » under a film's sheet. */
    async getCollection(
        collectionId: number,
        language: string,
        apiKey: string
    ): Promise<TmdbCollectionResponse> {
        return this.request<TmdbCollectionResponse>(
            `/collection/${collectionId}`,
            { language },
            apiKey
        );
    }

    /** Weekly trending titles for one media type */
    async getTrending(
        mediaType: 'movie' | 'tv',
        language: string,
        apiKey: string
    ): Promise<TmdbSearchResult[]> {
        const response = await this.request<TmdbSearchResponse>(
            `/trending/${mediaType}/week`,
            { language },
            apiKey
        );
        return response.results ?? [];
    }

    async getPersonDetails(
        personId: number,
        language: string,
        apiKey: string
    ): Promise<TmdbPersonWithBiography> {
        return this.request<TmdbPersonWithTranslations>(
            `/person/${personId}`,
            { language, append_to_response: personAppends(language) },
            apiKey
        ).then(withEnglishBiography);
    }

    /**
     * A person in one language, without the credits: the biography the app's
     * language lacks (the person client asks it in English).
     */
    async getPersonBiography(
        personId: number,
        language: string,
        apiKey: string
    ): Promise<Pick<TmdbPersonDetails, 'biography'>> {
        return this.request<TmdbPersonDetails>(
            `/person/${personId}`,
            { language },
            apiKey
        );
    }

    async getSeasonDetails(
        tmdbId: number,
        seasonNumber: number,
        language: string,
        apiKey: string
    ): Promise<TmdbSeasonDetails> {
        return this.request<TmdbSeasonDetails>(
            `/tv/${tmdbId}/season/${seasonNumber}`,
            { language },
            apiKey
        );
    }

    /**
     * C204 d (C312 b; Hugo, C260 1: « les homonymes avec leur affiche, leur
     * année ET leur réalisateur »): who made a title, for the rows of
     * « Choisir la bonne fiche » — a film's directors (its credits
     * alone), a series' creators (the show alone), each once, in TMDB's
     * order. Names are not translated: no language is asked.
     */
    async getMakers(
        mediaType: 'movie' | 'tv',
        tmdbId: number,
        apiKey: string
    ): Promise<string[]> {
        type Person = { name?: string | null; job?: string | null };
        const people =
            mediaType === 'tv'
                ? (
                      await this.request<{ created_by?: Person[] }>(
                          `/tv/${tmdbId}`,
                          {},
                          apiKey
                      )
                  ).created_by
                : (
                      await this.request<{ crew?: Person[] }>(
                          `/movie/${tmdbId}/credits`,
                          {},
                          apiKey
                      )
                  ).crew?.filter((person) => person.job === 'Director');
        const names: string[] = [];
        for (const person of people ?? []) {
            const name = person.name?.trim();
            if (name && !names.includes(name)) names.push(name);
        }
        return names;
    }

    /**
     * Cheap authenticated call to verify an API key. Used by the settings
     * "check key" button.
     */
    async validateApiKey(apiKey: string): Promise<boolean> {
        try {
            // The key typed here is checked on TMDB itself, never the PC's.
            await this.request('/configuration', {}, apiKey, true);
            return true;
        } catch {
            return false;
        }
    }

    /**
     * Asks one path of TMDB. Public for what is asked off startup
     * (`tmdb-people-and-platforms.ts`).
     */
    async request<T>(
        path: string,
        params: Record<string, string>,
        apiKey: string,
        direct = false
    ): Promise<T> {
        // 3R-TEL-ACTEUR-TMDB-F5: a phone with no key of its own asks its PC
        const relay = apiKey || direct ? null : tmdbRelay();
        if (relay) return this.relayed<T>(relay, path, params);
        const url = new URL(`${TMDB_API_BASE_URL}${path}`);
        for (const [key, value] of Object.entries(params)) {
            url.searchParams.set(key, value);
        }

        // v4 read access tokens are JWTs sent as a Bearer header; v3 keys
        // travel as the api_key query param
        const isBearerToken = apiKey.startsWith('eyJ');
        if (!isBearerToken) {
            url.searchParams.set('api_key', apiKey);
        }

        const response = await fetch(url.toString(), {
            ...(this.signal ? { signal: this.signal } : {}),
            headers: {
                accept: 'application/json',
                ...(isBearerToken ? { authorization: `Bearer ${apiKey}` } : {}),
            },
        });

        if (!response.ok) {
            throw new TmdbApiError(response.status, response.statusText);
        }

        return (await response.json()) as T;
    }

    /**
     * Through the PC's server (`<api>/tmdb/3`), which adds the PC's key:
     * neither `api_key` nor a TMDB token leaves this device.
     */
    private async relayed<T>(
        relay: TmdbRelay,
        path: string,
        params: Record<string, string>
    ): Promise<T> {
        const url = new URL(`${relay.baseUrl}${path}`);
        for (const [key, value] of Object.entries(params)) {
            url.searchParams.set(key, value);
        }
        const address = url.toString();
        const response = await fetch(address, {
            ...(this.signal ? { signal: this.signal } : {}),
            redirect: 'error',
            headers: { accept: 'application/json', ...relay.headers(address) },
        });
        if (!response.ok) {
            if (response.status === 503) relay.unavailable();
            throw new TmdbApiError(response.status, response.statusText);
        }
        return (await response.json()) as T;
    }
}
