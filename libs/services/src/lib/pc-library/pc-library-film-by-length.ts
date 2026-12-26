import { inject, Injectable } from '@angular/core';
import { cleanTitleForSearch } from '@iptvnator/shared/interfaces';
import { keepTmdbRow } from '@iptvnator/shared/tmdb';
import { TmdbApiService } from '../tmdb/tmdb-api.service';
import { TmdbCacheService } from '../tmdb/tmdb-cache.service';
import {
    TMDB_MATCH_CACHE_TTL_MS,
    TMDB_NEGATIVE_MATCH_CACHE_TTL_MS,
    tmdbSearchLanguageForTitle,
} from '../tmdb/tmdb-config';
import { TmdbEnrichmentService } from '../tmdb/tmdb-enrichment.service';
import { TmdbRuntimeService } from '../tmdb/tmdb-runtime.service';
import type { TmdbMovieDetails } from '../tmdb/tmdb.types';
import {
    pcLibraryAreNamesakes,
    pcLibraryKinOf,
    pcLibrarySaysWhole,
    pcLibrarySoughtName,
} from './pc-library-title-kin';

/** The file's length and TMDB's this close are one film's. */
const SLACK_SECONDS = 3 * 60;
/** Its year is written too: a longer cut is still that film. */
const SLACK_WITH_YEAR_SECONDS = 10 * 60;

export interface PcLibraryMeasuredFilm {
    readonly title: string;
    readonly year?: number;
    readonly durationSeconds: number;
}

/** By their days, both known: a film without one proves nothing. */
const isOlder = (
    one: TmdbMovieDetails | null,
    other: TmdbMovieDetails
): boolean =>
    !!one?.release_date &&
    !!other.release_date &&
    one.release_date < other.release_date;

/**
 * A film whose name TMDB does not know as it is written: « Transformers 5 »
 * is its « Transformers : The Last Knight ». Among those it proposes for that
 * name, the only one as long as the file. None, or two, is no answer: no
 * picture is better than another film's. Two are told apart for a saga's first
 * film alone: « Scream 1 » is the oldest « Scream », if it is the nearest too.
 * The only one whose name the file says whole needs no length, unless another
 * one bears that name.
 */
@Injectable({ providedIn: 'root' })
export class PcLibraryFilmByLength {
    private readonly api = inject(TmdbApiService);
    private readonly cache = inject(TmdbCacheService);
    private readonly runtime = inject(TmdbRuntimeService);
    private readonly tmdb = inject(TmdbEnrichmentService);

    async find(film: PcLibraryMeasuredFilm): Promise<TmdbMovieDetails | null> {
        const { durationSeconds, title, year } = film;
        const bare = pcLibrarySoughtName(title);
        const sought = cleanTitleForSearch(bare);
        const language = tmdbSearchLanguageForTitle(
            sought,
            this.runtime.appLanguage()
        );
        // v6: a « nothing » of v5, kept 7 days, knew no name said whole.
        const lookupKey = `title:${title.toLowerCase()}|year:${year ?? ''}|length:${durationSeconds}|v6`;
        const kept = await this.cache.get('movie', lookupKey, language);
        const keptMs = kept?.tmdbId
            ? TMDB_MATCH_CACHE_TTL_MS
            : TMDB_NEGATIVE_MATCH_CACHE_TTL_MS;
        if (this.cache.isFresh(kept, keptMs)) {
            return kept?.tmdbId ? this.page(kept.tmdbId) : null;
        }

        const proposed = await this.api.searchMovie(
            sought,
            null,
            language,
            this.runtime.apiKey()
        );
        const called = (how: 'kin' | 'same') =>
            proposed.filter((one) => pcLibraryKinOf(film, one) === how);
        const same = called('same');
        // « Saw » is a film: 87 minutes do not make it « Saw 3D ».
        const candidates = same.length > 0 ? same : called('kin');
        // All of them, 20 at most: the last one may be a second one as long.
        const pages = (
            await Promise.all(candidates.map(({ id }) => this.page(id)))
        ).filter((page): page is TmdbMovieDetails => !!page);
        // So may a page that did not come.
        if (pages.length < candidates.length) return null;
        const [whole = null, ...alsoWhole] = pages.filter((page) =>
            pcLibrarySaysWhole(title, page, page.belongs_to_collection?.name)
        );
        const byName =
            whole &&
            alsoWhole.length === 0 &&
            !pages.some(
                (page) => page !== whole && pcLibraryAreNamesakes(page, whole)
            )
                ? whole
                : null;
        const slack = year ? SLACK_WITH_YEAR_SECONDS : SLACK_SECONDS;
        const gap = ({ runtime }: TmdbMovieDetails) =>
            runtime
                ? Math.abs(runtime * 60 - durationSeconds)
                : Number.POSITIVE_INFINITY;
        const [nearest = null, ...others] = pages
            .filter((page) => gap(page) <= slack)
            .sort((one, other) => gap(one) - gap(other));
        const isFirst =
            bare !== title && others.every((other) => isOlder(nearest, other));
        const byLength = others.length === 0 || isFirst ? nearest : null;
        const found = byName ?? byLength;
        keepTmdbRow(this.cache, {
            language,
            lookupKey,
            mediaType: 'movie',
            payload: null,
            tmdbId: found?.id ?? null,
        });
        return found;
    }

    /** Kept 30 days, in his language. */
    private page(tmdbId: number): Promise<TmdbMovieDetails | null> {
        return this.tmdb.getDetailsForMatch(
            'movie',
            tmdbId
        ) as Promise<TmdbMovieDetails | null>;
    }
}
