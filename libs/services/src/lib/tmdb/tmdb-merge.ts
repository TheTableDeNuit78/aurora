import { extractTmdbCertifications } from '@iptvnator/shared/tmdb/certifications';

import {
    normalizeSeriesStatus,
    readProviderRating,
    StalkerVodInfo,
    TmdbCountryFacet,
    TmdbGenreFacet,
    TmdbMediaType,
    TmdbRecommendation,
    XtreamSerieInfo,
    XtreamVodInfo,
} from '@iptvnator/shared/interfaces';
import { tmdbBackdropUrl, tmdbPosterUrl } from './tmdb-config';
import {
    castNames,
    creatorNames,
    directorNames,
    enrichedCast,
    enrichedCreators,
    enrichedDirectors,
    fullCast,
    fullTvCast,
    limitCast,
    unifiedTvCast,
} from './tmdb-credits';
import { extractYear } from '@iptvnator/shared/interfaces';
import { shownOverview } from './tmdb-overview-merge';
import { TmdbDetails, TmdbMovieDetails, TmdbTvDetails } from './tmdb.types';

/**
 * Field-level merge of TMDB metadata into provider detail objects.
 * The provider stays authoritative for stream-related data; TMDB wins for
 * editorial fields (plot, cast, director, genres, rating, artwork) when it
 * has a value, otherwise the provider value is kept (the plot: only when it
 * has one in the app's language, `shownOverview`). Nothing is mutated.
 * People (cast, directors, creators) are extracted in `tmdb-credits.ts`.
 */

const MAX_RECOMMENDATIONS = 12;

/** Best YouTube trailer key: official trailer > any trailer > teaser */
function pickTrailerKey(details: TmdbDetails): string {
    const videos = (details.videos?.results ?? []).filter(
        (video) => video.site === 'YouTube' && Boolean(video.key)
    );
    const best =
        videos.find((video) => video.type === 'Trailer' && video.official) ??
        videos.find((video) => video.type === 'Trailer') ??
        videos.find((video) => video.type === 'Teaser');
    return best?.key ?? '';
}

function recommendationList(details: TmdbDetails): TmdbRecommendation[] {
    return (details.recommendations?.results ?? [])
        .slice(0, MAX_RECOMMENDATIONS)
        .map((result) => ({
            tmdbId: result.id,
            title: (result.title ?? result.name ?? '').trim(),
            year: extractYear(result.release_date ?? result.first_air_date),
            posterUrl: tmdbPosterUrl(result.poster_path),
        }))
        .filter((recommendation) => recommendation.title !== '');
}

function genreNames(details: TmdbDetails): string {
    return (details.genres ?? [])
        .map((genre) => genre.name)
        .filter(Boolean)
        .join(', ');
}

/** Structured genres for the sheet's genre chip */
function genreFacets(details: TmdbDetails): TmdbGenreFacet[] {
    return (details.genres ?? [])
        .filter((genre) => Number.isInteger(genre.id) && !!genre.name?.trim())
        .map((genre) => ({ id: genre.id, name: genre.name }));
}

/**
 * Structured countries for the sheet's country chips.
 *
 * Built from `origin_country`, never from the fuller
 * `production_countries`: a title's country is where it comes from, not
 * every co-producer's. Names come
 * from `production_countries` (the only place TMDB states them), and a
 * code it does not name is dropped rather than rendered as a bare "FR".
 */
function countryFacets(details: TmdbDetails): TmdbCountryFacet[] {
    const namesByCode = new Map(
        (details.production_countries ?? [])
            .filter((entry) => !!entry.iso_3166_1 && !!entry.name)
            .map((entry) => [entry.iso_3166_1 as string, entry.name as string])
    );
    return (details.origin_country ?? [])
        .filter((code) => namesByCode.has(code))
        .map((code) => ({ code, name: namesByCode.get(code) as string }));
}

function tmdbRating(details: TmdbDetails): number | null {
    const { vote_average: average, vote_count: count } = details;
    return average && average > 0 && count && count > 0
        ? Math.round(average * 10) / 10
        : null;
}

/**
 * C145 d4 (Hugo, 25 Nov 2026 at 21:00: « C145 fait le meilleur possible
 * ect »): the provider's rating first — the one its card shows, so the sheet
 * no longer turns 7.3 into ★ 7.7 when TMDB comes — and TMDB's only where the
 * provider gives none. « None » is `readProviderRating`'s: blank, a stand-in
 * (« N/A », « - ») or 0. The old sheet took `m.rating ?? tmdb?.rating`
 * (MovieDetailPage.tsx:266), where a provider's 0 hid the rating instead.
 */
function keepsProviderRating(value: unknown): boolean {
    return readProviderRating(value) !== undefined;
}

/** TMDB backdrop first, then the provider's own entries (deduplicated) */
function mergedBackdrops(
    details: TmdbDetails,
    // Some panels send backdrop_path as a plain string despite the typing
    providerBackdrops: string[] | string | undefined
): string[] {
    const tmdbUrl = tmdbBackdropUrl(details.backdrop_path);
    const provider = (
        Array.isArray(providerBackdrops)
            ? providerBackdrops
            : [providerBackdrops]
    ).filter((value): value is string => typeof value === 'string' && !!value);
    return tmdbUrl
        ? [tmdbUrl, ...provider.filter((url) => url !== tmdbUrl)]
        : provider;
}

function prefer(tmdbValue: string | null | undefined, providerValue: string) {
    return tmdbValue?.trim() ? tmdbValue : providerValue;
}

/**
 * TMDB's title, kept beside the provider's `name` (which search, history and
 * matching go on reading): the sheet's `h1`, as the old Aurora's
 * `tmdb?.title ?? m.name` (MovieDetailPage.tsx:275). Off when TMDB has none.
 */
function tmdbTitleField(title: string | null | undefined) {
    const trimmed = title?.trim();
    return trimmed ? { tmdb_title: trimmed } : {};
}

/**
 * The saga TMDB puts the film in, for « Saga — … » under its sheet (idea 20);
 * `undefined` when it is in none, so a film matched again leaves its old one.
 */
function collectionRef(
    details: TmdbMovieDetails
): XtreamVodInfo['tmdb_collection'] {
    const saga = details.belongs_to_collection;
    if (!saga || !Number.isInteger(saga.id) || saga.id <= 0) return undefined;
    const name = saga.name?.trim();
    return name ? { id: saga.id, name } : { id: saga.id };
}

export function mergeVodInfoWithTmdb(
    info: XtreamVodInfo,
    details: TmdbMovieDetails
): XtreamVodInfo {
    // The row gets the whole cast (C154 a), the text line its first ten.
    const movieCast = fullCast(details.credits);
    const tmdbCast = enrichedCast(movieCast);
    const tmdbDirectors = enrichedDirectors(details.credits);
    const trailer = pickTrailerKey(details);
    const recommendations = recommendationList(details);
    const cast = castNames(limitCast(movieCast));
    const director = directorNames(details.credits);
    const genre = genreNames(details);
    const tmdbGenres = genreFacets(details);
    const tmdbCountries = countryFacets(details);
    const rating = tmdbRating(details);
    const poster = tmdbPosterUrl(details.poster_path);
    const country = (details.production_countries ?? [])
        .map((entry) => entry.name)
        .filter(Boolean)
        .join(', ');

    return {
        ...info,
        tmdb_certifications: extractTmdbCertifications(details, 'movie'),
        tmdb_id: details.id,
        ...tmdbTitleField(details.title),
        plot: shownOverview(details, info.plot, info.description),
        description: shownOverview(details, info.description, info.plot),
        cast: prefer(cast, info.cast),
        actors: prefer(cast, info.actors),
        director: prefer(director, info.director),
        genre: prefer(genre, info.genre),
        rating: keepsProviderRating(info.rating)
            ? info.rating
            : (rating ?? info.rating),
        // The rating the sheet shows and a download keeps (rating_imdb first,
        // vod-details-hero.presenter.ts, vod-details-downloads.service.ts):
        // the provider's own, `rating_imdb` then the lone `rating` Hugo's
        // provider sends, and TMDB's only when it gives neither.
        rating_imdb:
            readProviderRating(info.rating_imdb) ??
            readProviderRating(info.rating) ??
            (rating !== null ? String(rating) : ''),
        releasedate: info.releasedate || (details.release_date ?? ''),
        ...(info.releasedate ? {} : { tmdb_supplied_release_date: true }),
        country: info.country || country,
        movie_image: prefer(poster, info.movie_image),
        cover_big: prefer(poster, info.cover_big),
        backdrop_path: mergedBackdrops(details, info.backdrop_path),
        episode_run_time: info.episode_run_time || (details.runtime ?? 0),
        youtube_trailer: prefer(trailer, info.youtube_trailer),
        ...(tmdbDirectors.length > 0 ? { tmdb_directors: tmdbDirectors } : {}),
        ...(tmdbCast.length > 0 ? { tmdb_cast: tmdbCast } : {}),
        ...(recommendations.length > 0
            ? { tmdb_recommendations: recommendations }
            : {}),
        ...(tmdbGenres.length > 0 ? { tmdb_genres: tmdbGenres } : {}),
        ...(tmdbCountries.length > 0 ? { tmdb_countries: tmdbCountries } : {}),
        // Stated even when absent: TMDB alone says which saga, if any.
        tmdb_collection: collectionRef(details),
    };
}

export function mergeSerieInfoWithTmdb(
    info: XtreamSerieInfo,
    details: TmdbTvDetails
): XtreamSerieInfo {
    const tmdbCast = enrichedCast(fullTvCast(details));
    const tmdbDirectors = enrichedCreators(details);
    const status = normalizeSeriesStatus(details.status);
    const trailer = pickTrailerKey(details);
    const recommendations = recommendationList(details);
    const cast = castNames(limitCast(unifiedTvCast(details)));
    const creators = creatorNames(details);
    const genre = genreNames(details);
    const tmdbGenres = genreFacets(details);
    const tmdbCountries = countryFacets(details);
    const rating = tmdbRating(details);
    const poster = tmdbPosterUrl(details.poster_path);

    return {
        ...info,
        tmdb_certifications: extractTmdbCertifications(details, 'tv'),
        plot: shownOverview(details, info.plot),
        cast: prefer(cast, info.cast),
        director: prefer(creators, info.director),
        genre: prefer(genre, info.genre),
        // C145 d4: the provider's rating first (Tulsa King stays 9.0).
        ...(keepsProviderRating(info.rating) || rating === null
            ? { rating: info.rating, rating_5based: info.rating_5based }
            : {
                  rating: String(rating),
                  rating_5based: Math.round(rating * 5) / 10,
              }),
        releaseDate: info.releaseDate || (details.first_air_date ?? ''),
        ...(info.releaseDate ? {} : { tmdb_supplied_release_date: true }),
        cover: prefer(poster, info.cover),
        backdrop_path: mergedBackdrops(details, info.backdrop_path),
        youtube_trailer: prefer(trailer, info.youtube_trailer),
        tmdb_id: details.id,
        ...tmdbTitleField(details.name),
        ...(status ? { tmdb_status: status } : {}),
        ...(tmdbDirectors.length > 0 ? { tmdb_directors: tmdbDirectors } : {}),
        ...(tmdbCast.length > 0 ? { tmdb_cast: tmdbCast } : {}),
        ...(recommendations.length > 0
            ? { tmdb_recommendations: recommendations }
            : {}),
        ...(tmdbGenres.length > 0 ? { tmdb_genres: tmdbGenres } : {}),
        ...(tmdbCountries.length > 0 ? { tmdb_countries: tmdbCountries } : {}),
    };
}

/**
 * Merge for Stalker portal detail objects. One function covers movies and
 * series — both render from the same `StalkerVodInfo` shape. The TMDB
 * rating only FILLS `rating_imdb` (the UI labels it as IMDb, so a present
 * provider value must not be overwritten with a TMDB score).
 */
export function mergeStalkerInfoWithTmdb(
    info: StalkerVodInfo,
    details: TmdbMovieDetails | TmdbTvDetails,
    mediaType: TmdbMediaType
): StalkerVodInfo {
    const selectedCast =
        mediaType === 'movie'
            ? fullCast(details.credits)
            : fullTvCast(details as TmdbTvDetails);
    const tmdbCast = enrichedCast(selectedCast);
    const tmdbDirectors =
        mediaType === 'movie'
            ? enrichedDirectors(details.credits)
            : enrichedCreators(details as TmdbTvDetails);
    const status =
        mediaType === 'tv'
            ? normalizeSeriesStatus((details as TmdbTvDetails).status)
            : null;
    const trailer = pickTrailerKey(details);
    const recommendations = recommendationList(details);
    const cast = castNames(
        limitCast(
            mediaType === 'movie'
                ? selectedCast
                : unifiedTvCast(details as TmdbTvDetails)
        )
    );
    const director =
        mediaType === 'movie'
            ? directorNames(details.credits)
            : creatorNames(details as TmdbTvDetails);
    const genre = genreNames(details);
    const tmdbGenres = genreFacets(details);
    const tmdbCountries = countryFacets(details);
    const rating = tmdbRating(details);
    const poster = tmdbPosterUrl(details.poster_path);
    const backdrop = tmdbBackdropUrl(details.backdrop_path);
    const releaseDate =
        mediaType === 'movie'
            ? (details as TmdbMovieDetails).release_date
            : (details as TmdbTvDetails).first_air_date;
    const runtime =
        mediaType === 'movie'
            ? ((details as TmdbMovieDetails).runtime ?? 0)
            : 0;

    return {
        ...info,
        tmdb_certifications: extractTmdbCertifications(details, mediaType),
        description: shownOverview(details, info.description),
        actors: prefer(cast, info.actors),
        director: prefer(director, info.director),
        genre: prefer(genre, info.genre),
        releasedate: info.releasedate || (releaseDate ?? ''),
        ...(info.releasedate ? {} : { tmdb_supplied_release_date: true }),
        movie_image: prefer(poster, info.movie_image),
        rating_imdb:
            info.rating_imdb || (rating !== null ? String(rating) : ''),
        tmdb_id: details.id,
        ...(status ? { tmdb_status: status } : {}),
        ...(runtime > 0 ? { tmdb_runtime: runtime } : {}),
        ...(backdrop ? { tmdb_backdrop: backdrop } : {}),
        ...(trailer ? { tmdb_trailer: trailer } : {}),
        ...(tmdbDirectors.length > 0 ? { tmdb_directors: tmdbDirectors } : {}),
        ...(tmdbCast.length > 0 ? { tmdb_cast: tmdbCast } : {}),
        ...(recommendations.length > 0
            ? { tmdb_recommendations: recommendations }
            : {}),
        ...(tmdbGenres.length > 0 ? { tmdb_genres: tmdbGenres } : {}),
        ...(tmdbCountries.length > 0 ? { tmdb_countries: tmdbCountries } : {}),
        // The media type this item actually matched as (embedded-VOD
        // series → tv), read again by the match dialog
        tmdb_media_type: mediaType,
    };
}
