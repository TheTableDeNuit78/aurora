import { Injectable, inject } from '@angular/core';
import { TmdbApiService } from './tmdb-api.service';
import { TmdbCacheService } from './tmdb-cache.service';
import { TMDB_TRENDING_CACHE_TTL_MS, tmdbPosterUrl } from './tmdb-config';
import { extractYear, phoneApp } from '@iptvnator/shared/interfaces';
import { keepTmdbRow } from '@iptvnator/shared/tmdb';
import { TmdbRuntimeService } from './tmdb-runtime.service';
import { TmdbSearchResult, TmdbTrendingEntry } from './tmdb.types';

const TRENDING_LOOKUP_KEY = 'trending:week';
/** The phone app shows a list this old while it asks for the new one. */
const PHONE_TRENDING_SHOWN_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Weekly TMDB trending for the dashboard rail. Movie and TV lists are
 * fetched separately (one request each, cached for a day per language)
 * and merged by popularity.
 */
@Injectable({ providedIn: 'root' })
export class TmdbTrendingService {
    private readonly runtime = inject(TmdbRuntimeService);
    private readonly api = inject(TmdbApiService);
    private readonly cache = inject(TmdbCacheService);

    async getTrendingWeek(limit = 18): Promise<TmdbTrendingEntry[]> {
        if (!this.runtime.isEnabled()) {
            return [];
        }

        const [movies, tv] = await Promise.all([
            this.getTrendingFor('movie'),
            this.getTrendingFor('tv'),
        ]);

        return [...movies, ...tv]
            .sort((a, b) => b.popularity - a.popularity)
            .slice(0, limit);
    }

    /**
     * The list kept outlives a failed request: a known week is better than
     * none. The phone app (4.41) shows it at once, a week old at most, and
     * keeps the new one for its next opening: nothing moves under the finger.
     */
    private async getTrendingFor(
        mediaType: 'movie' | 'tv'
    ): Promise<TmdbTrendingEntry[]> {
        let kept: TmdbTrendingEntry[] | null = null;
        try {
            const language = this.runtime.language();
            const cached = await this.cache.get(
                mediaType,
                TRENDING_LOOKUP_KEY,
                language
            );
            kept = this.readKept(cached?.payload, mediaType);
            if (
                kept &&
                this.cache.isFresh(cached, TMDB_TRENDING_CACHE_TTL_MS)
            ) {
                return kept;
            }

            const asked = this.ask(mediaType, language);
            if (
                kept &&
                phoneApp() &&
                this.cache.isFresh(cached, PHONE_TRENDING_SHOWN_MS)
            ) {
                asked.catch(() => undefined);
                return kept;
            }
            return await asked;
        } catch (error) {
            console.warn(`TMDB trending (${mediaType}) failed:`, error);
            return kept ?? [];
        }
    }

    private async ask(
        mediaType: 'movie' | 'tv',
        language: string
    ): Promise<TmdbTrendingEntry[]> {
        const results = await this.api.getTrending(
            mediaType,
            language,
            this.runtime.apiKey()
        );
        keepTmdbRow(this.cache, {
            mediaType,
            lookupKey: TRENDING_LOOKUP_KEY,
            language,
            tmdbId: null,
            payload: JSON.stringify(results),
        });
        return this.toEntries(results, mediaType);
    }

    /** Null: nothing kept, or a damaged row — it is asked again. */
    private readKept(
        payload: string | null | undefined,
        mediaType: 'movie' | 'tv'
    ): TmdbTrendingEntry[] | null {
        if (!payload) return null;
        try {
            return this.toEntries(
                JSON.parse(payload) as TmdbSearchResult[],
                mediaType
            );
        } catch {
            return null;
        }
    }

    private toEntries(
        results: TmdbSearchResult[],
        mediaType: 'movie' | 'tv'
    ): TmdbTrendingEntry[] {
        return results
            .map((result) => {
                const title = result.title ?? result.name ?? '';
                const original =
                    result.original_title ?? result.original_name ?? '';
                const rating =
                    (result.vote_count ?? 0) > 0 && result.vote_average
                        ? result.vote_average.toFixed(1)
                        : null;
                return {
                    tmdbId: result.id,
                    mediaType,
                    title,
                    ...(original !== '' && original !== title
                        ? { originalTitle: original }
                        : {}),
                    year: extractYear(
                        result.release_date ?? result.first_air_date
                    ),
                    posterUrl: tmdbPosterUrl(result.poster_path),
                    rating,
                    popularity: result.popularity ?? 0,
                };
            })
            .filter((entry) => entry.tmdbId > 0 && entry.title !== '');
    }
}
