import { inject, Injectable } from '@angular/core';
import {
    extractYear,
    TMDB_TRENDING_CACHE_TTL_MS,
    TmdbApiService,
    TmdbCacheService,
    TmdbRuntimeService,
} from '@iptvnator/services';
import { keepTmdbRow, type TmdbPlatformRow } from '@iptvnator/shared/tmdb';
import {
    getPlatforms,
    getPlatformTitles,
} from '@iptvnator/shared/tmdb/people-and-platforms';
import { type CatalogPlatform, knownPlatformsOf } from './known-platforms';

export type PlatformKind = 'movie' | 'tv';

/** A title a platform has, as TMDB names it. */
export interface PlatformTitle {
    readonly title: string;
    /** Only when it differs from the French one. */
    readonly originalTitle?: string;
    readonly year: number | null;
}

/** Some of a platform's titles, the most popular first. */
export interface PlatformTitles {
    readonly titles: readonly PlatformTitle[];
    /** Whether TMDB has more after these. */
    readonly more: boolean;
}

/** Where the titles are watched: the app is French. */
const REGION = 'FR';
/** Pages of 20 titles asked at a time: TMDB takes some 40 requests a second. */
export const PAGES_PER_BATCH = 5;
/** TMDB refuses the pages after this one. */
const LAST_PAGE = 500;

/**
 * Idea 65: what TMDB says is on each platform in France (its data comes from
 * JustWatch, which README.md names). Every answer is kept a day.
 */
@Injectable({ providedIn: 'root' })
export class PlatformTitlesService {
    private readonly runtime = inject(TmdbRuntimeService);
    private readonly api = inject(TmdbApiService);
    private readonly cache = inject(TmdbCacheService);

    /** False without TMDB: the page then offers no platform. */
    available(): boolean {
        return this.runtime.isEnabled();
    }

    async platforms(kind: PlatformKind): Promise<CatalogPlatform[]> {
        const rows = await this.kept<TmdbPlatformRow[]>(
            kind,
            `platforms:${REGION}`,
            async () => {
                const listed = await getPlatforms(
                    this.api,
                    kind,
                    REGION,
                    this.runtime.language(),
                    this.runtime.apiKey()
                );
                // Its logos and its order in each country stay out of the base.
                return listed.map((row) => ({
                    provider_id: row.provider_id,
                    provider_name: row.provider_name,
                }));
            }
        );
        return knownPlatformsOf(rows);
    }

    /** The `batch`-th hundred titles of a platform, from 0. */
    titles(
        kind: PlatformKind,
        platform: CatalogPlatform,
        batch: number
    ): Promise<PlatformTitles> {
        return this.kept(
            kind,
            `platform:${REGION}:${platform.ids.join('-')}:${batch}`,
            () => this.askTitles(kind, platform, batch)
        );
    }

    private async askTitles(
        kind: PlatformKind,
        platform: CatalogPlatform,
        batch: number
    ): Promise<PlatformTitles> {
        const ask = (page: number) =>
            getPlatformTitles(
                this.api,
                kind,
                { providers: platform.ids, region: REGION, page },
                this.runtime.language(),
                this.runtime.apiKey()
            );
        const first = batch * PAGES_PER_BATCH + 1;
        // The first page says how many there are: none is asked past the end.
        const head = await ask(first);
        const end = Math.min(head.total_pages ?? first, LAST_PAGE);
        const last = Math.min(first + PAGES_PER_BATCH - 1, end);
        const others: ReturnType<typeof ask>[] = [];
        for (let page = first + 1; page <= last; page += 1) {
            others.push(ask(page));
        }
        const titles: PlatformTitle[] = [];
        for (const { results } of [head, ...(await Promise.all(others))]) {
            for (const result of results ?? []) {
                const title = result.title ?? result.name ?? '';
                const original =
                    result.original_title ?? result.original_name ?? '';
                if (!title) continue;
                titles.push({
                    title,
                    ...(original && original !== title
                        ? { originalTitle: original }
                        : {}),
                    year: extractYear(
                        result.release_date ?? result.first_air_date
                    ),
                });
            }
        }
        return { titles, more: last < end };
    }

    /** The kept answer while it is fresh, else TMDB's, kept behind it. */
    private async kept<T>(
        kind: PlatformKind,
        lookupKey: string,
        ask: () => Promise<T>
    ): Promise<T> {
        const language = this.runtime.language();
        const row = await this.cache.get(kind, lookupKey, language);
        if (
            row?.payload &&
            this.cache.isFresh(row, TMDB_TRENDING_CACHE_TTL_MS)
        ) {
            try {
                return JSON.parse(row.payload) as T;
            } catch {
                // A damaged row: TMDB is asked again.
            }
        }
        const answer = await ask();
        keepTmdbRow(this.cache, {
            mediaType: kind,
            lookupKey,
            language,
            tmdbId: null,
            payload: JSON.stringify(answer),
        });
        return answer;
    }
}
