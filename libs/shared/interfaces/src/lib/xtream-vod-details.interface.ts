import type { ContentCertification } from './content-certification';
import type { ContentMetadataPatch } from './content-metadata.interface';
import {
    TmdbCountryFacet,
    TmdbEnrichedCastMember,
    TmdbGenreFacet,
    TmdbRecommendation,
} from './tmdb.interface';

export interface XtreamVodInfo {
    /** Provider identity retained while a user-selected TMDB result supplies display metadata. */
    tmdb_provider_identity?: Omit<ContentMetadataPatch, 'backdropUrl'>;
    /** All country classifications supplied by TMDB. */
    tmdb_certifications?: readonly ContentCertification[];
    kinopoisk_url: string;
    tmdb_id: number | string;
    name: string;
    o_name: string;
    cover_big: string;
    movie_image: string;
    releasedate: string;
    /**
     * Set by TMDB enrichment when it filled `releasedate` itself because the
     * provider sent none. Absent in raw provider responses, and absent after
     * a merge that kept the provider's own date.
     *
     * The merge substitutes silently, so afterwards the field alone cannot
     * say who stated the date. Anything recording it as a PROVIDER fact —
     * `content.release_year`, and the exclusion index's `trustedReleaseYear`
     * — must read this first, or an inferred year ends up gating decisions
     * that are only sound on a stated one.
     */
    tmdb_supplied_release_date?: boolean;
    episode_run_time: number;
    youtube_trailer: string;
    director: string;
    actors: string;
    cast: string;
    description: string;
    plot: string;
    age: string;
    mpaa_rating: string;
    rating_count_kinopoisk: number;
    country: string;
    genre: string;
    backdrop_path: string[];
    duration_secs: number;
    duration: string;
    video: string[];
    audio: string[];
    bitrate: number;
    rating: number | string;
    runtime?: string;
    status?: string;
    rating_kinopoisk?: string;
    rating_imdb?: string;
    /** Populated by TMDB enrichment; absent in raw provider responses */
    tmdb_cast?: TmdbEnrichedCastMember[];
    /** Directors (movies) / creators (series) as clickable person chips */
    tmdb_directors?: TmdbEnrichedCastMember[];
    /** Populated by TMDB enrichment; matched against the catalog in views */
    tmdb_recommendations?: TmdbRecommendation[];
    /** Populated by TMDB enrichment; the sheet's genre and country chips */
    tmdb_genres?: TmdbGenreFacet[];
    tmdb_countries?: TmdbCountryFacet[];
    /**
     * Populated by TMDB enrichment: TMDB's own title (a movie's `title`, a
     * series' `name`), the sheet's `h1`; `name` stays the provider's.
     */
    tmdb_title?: string;
    /**
     * Populated by TMDB enrichment: the saga TMDB puts the film in
     * (`belongs_to_collection`), for « Saga — … » under its sheet (idea 20).
     */
    tmdb_collection?: { id: number; name?: string };
}

export interface XtreamVodMovieData {
    stream_id: number;
    name: string;
    added: string;
    category_id: string;
    container_extension: string;
    custom_sid: string | null;
    direct_source: string;
    category_ids?: number[];
}

export interface XtreamVodDetails {
    info?: XtreamVodInfo | [] | null;
    movie_data?: XtreamVodMovieData;
}

export function getXtreamVodInfo(
    details: Pick<XtreamVodDetails, 'info'> | null | undefined
): XtreamVodInfo | null {
    const info = details?.info;
    if (!info || Array.isArray(info) || typeof info !== 'object') {
        return null;
    }
    return info;
}

export function hasXtreamVodInfo(
    details: Pick<XtreamVodDetails, 'info'> | null | undefined
): details is XtreamVodDetails & { info: XtreamVodInfo } {
    return getXtreamVodInfo(details) !== null;
}

/**
 * C204 d: a film's name as its list wrote it — its card's, the key its TMDB
 * choice is kept under (`TmdbMatchIdentity.title`) —, not the detail's
 * `info.name` (« The Odyssey » beside the list's « FR - The Odyssey (2026) »,
 * read in Hugo's provider): `movie_data.name`, then the row's own `name` or
 * `title`, as `vodInfoForEnrichment` reads them. Untrimmed: the cards' names
 * are keyed by the provider's exact text. Null without one.
 */
export function xtreamVodListTitle(item: unknown): string | null {
    if (!item || typeof item !== 'object') return null;
    const row = item as {
        movie_data?: { name?: unknown } | null;
        name?: unknown;
        title?: unknown;
    };
    return (
        [row.movie_data?.name, row.name, row.title].find(
            (value): value is string =>
                typeof value === 'string' && value.trim().length > 0
        ) ?? null
    );
}
