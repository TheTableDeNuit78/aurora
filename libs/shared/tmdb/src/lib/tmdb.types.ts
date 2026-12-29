/**
 * Response shapes of the TMDB v3 API endpoints used for enrichment.
 * Only fields the app consumes are typed; payloads are cached verbatim so
 * later phases can pick up additional fields without refetching.
 */

export interface TmdbSearchResult {
    id: number;
    original_language?: string;
    origin_country?: string[];
    overview?: string;
    /** Movie results */
    title?: string;
    original_title?: string;
    release_date?: string;
    /** TV results */
    name?: string;
    original_name?: string;
    first_air_date?: string;
    popularity?: number;
    vote_count?: number;
    vote_average?: number;
    poster_path?: string | null;
}

/** A person found by their name (idea 116), with what they are known for. */
export interface TmdbPersonSearchResult {
    id: number;
    name: string;
    profile_path?: string | null;
    popularity?: number;
    known_for?: TmdbSearchResult[];
}

/** One dashboard-ready trending title (movie or series) */
export interface TmdbTrendingEntry {
    tmdbId: number;
    mediaType: 'movie' | 'tv';
    title: string;
    /**
     * TMDB's original title, when it differs from `title`: a provider often
     * names a film in its original language (« The Odyssey » for the French
     * « L'Odyssée » — Hugo, 10 Dec 2026 at 15:00), so the library is searched
     * under both.
     */
    originalTitle?: string;
    year: number | null;
    posterUrl: string | null;
    /** vote_average rounded to one decimal, null without votes */
    rating: string | null;
    popularity: number;
}

export interface TmdbSearchResponse {
    results?: TmdbSearchResult[];
    total_pages?: number;
}

/** A platform TMDB offers in one country (`/watch/providers/…`). */
export interface TmdbPlatformRow {
    readonly provider_id: number;
    readonly provider_name: string;
}

export interface TmdbCastMember {
    id?: number;
    name: string;
    character?: string;
    order?: number;
    profile_path?: string | null;
}

export interface TmdbCrewMember {
    id?: number;
    name: string;
    job?: string;
    department?: string;
    profile_path?: string | null;
}

export interface TmdbCredits {
    cast?: TmdbCastMember[];
    crew?: TmdbCrewMember[];
}

/**
 * `/tv/{id}/aggregate_credits` groups a person's work across the whole
 * run, so a character lives in `roles[]` rather than on the member.
 */
export interface TmdbAggregateCastMember {
    id?: number;
    name: string;
    order?: number;
    profile_path?: string | null;
    total_episode_count?: number;
    roles?: { character?: string; episode_count?: number }[];
}

export interface TmdbAggregateCredits {
    cast?: TmdbAggregateCastMember[];
}

export interface TmdbGenre {
    id: number;
    name: string;
}

export interface TmdbVideo {
    key: string;
    site?: string;
    type?: string;
    official?: boolean;
    name?: string;
    iso_639_1?: string;
}

interface TmdbDetailsBase {
    id: number;
    overview?: string;
    /** ISO 639-1 code of the content's original language ("ru") */
    original_language?: string;
    genres?: TmdbGenre[];
    vote_average?: number;
    vote_count?: number;
    poster_path?: string | null;
    backdrop_path?: string | null;
    /**
     * The best-voted backdrop with no text on it (TMDB `iso_639_1` null),
     * picked from the appended `images` when the details were fetched, so
     * the cache keeps one path instead of the list; `null` when TMDB has
     * none. Absent on payloads cached before it existed.
     */
    textless_backdrop_path?: string | null;
    /**
     * The second-best of those, never the same file (C261: Films' and
     * Series' showcase fades to it at half time); `null` when TMDB has fewer
     * than two. Absent on payloads cached before it existed.
     */
    textless_backdrop_path_2?: string | null;
    /**
     * Ours, never TMDB's: the page brought the trailers of the app's language
     * and of the original one, and there were none (`withShownVideos`).
     * Absent on payloads cached before it existed: those are asked again.
     */
    aurora_no_trailer?: true;
    /**
     * Ours, never TMDB's: it has no overview in the app's language, and
     * `overview` is the title's own language's. A text of the provider's then
     * goes first (`shownOverview`).
     */
    aurora_original_overview?: true;
    credits?: TmdbCredits;
    videos?: { results?: TmdbVideo[] };
    recommendations?: { results?: TmdbSearchResult[] };
    /** Present on both /movie and /tv details payloads */
    production_countries?: { iso_3166_1?: string; name?: string }[];
    /**
     * ISO 3166-1 codes of the countries the title ORIGINATES from — a
     * subset of `production_countries` for co-productions: what the sheet's
     * country chips are built from.
     */
    origin_country?: string[];
}

export interface TmdbClassificationResponse<T> {
    results?: T[];
    /** A failed appended endpoint must not discard the other metadata. */
    status_code?: number;
}

export interface TmdbMovieRelease {
    certification?: string;
    type?: number;
}

export interface TmdbCountryReleases {
    iso_3166_1?: string;
    release_dates?: TmdbMovieRelease[];
}

export interface TmdbTvClassification {
    iso_3166_1?: string;
    rating?: string;
}

export interface TmdbMovieDetails extends TmdbDetailsBase {
    release_dates?: TmdbClassificationResponse<TmdbCountryReleases>;
    title?: string;
    original_title?: string;
    release_date?: string;
    runtime?: number;
    /** The saga the film belongs to; `null` when it is in none (idea 20). */
    belongs_to_collection?: TmdbCollectionRef | null;
}

/** A saga as `/movie/{id}` names it in `belongs_to_collection`. */
export interface TmdbCollectionRef {
    id: number;
    name?: string;
    poster_path?: string | null;
    backdrop_path?: string | null;
}

/** One film of a saga, as `/collection/{id}` lists it in `parts`. */
export interface TmdbCollectionPart {
    id: number;
    title?: string;
    original_title?: string;
    /** `YYYY-MM-DD`; empty or absent for an announced film. */
    release_date?: string | null;
    poster_path?: string | null;
}

/** `/collection/{id}`: a saga and its films, in TMDB's order. */
export interface TmdbCollectionResponse {
    id: number;
    name?: string;
    parts?: TmdbCollectionPart[];
}

export interface TmdbTvDetails extends TmdbDetailsBase {
    content_ratings?: TmdbClassificationResponse<TmdbTvClassification>;
    name?: string;
    original_name?: string;
    first_air_date?: string;
    /** English production status ("Ended", "Returning Series", ...) */
    status?: string;
    /** Series-wide cast; `credits` alone covers only the latest season */
    aggregate_credits?: TmdbAggregateCredits;
    episode_run_time?: number[];
    created_by?: {
        id?: number;
        name: string;
        profile_path?: string | null;
    }[];
    /** Per-season summaries, including each season's own poster */
    seasons?: TmdbSeasonSummary[];
    /** The next episode TMDB knows of; `null` once the show has none */
    next_episode_to_air?: TmdbAiredEpisode | null;
    /** ISO 3166-1 codes of the countries the show comes from */
    origin_country?: string[];
}

/** An episode as `/tv/{id}` names it in `next_episode_to_air`. */
export interface TmdbAiredEpisode {
    season_number?: number;
    episode_number?: number;
    /** Its first airing day in its country of origin (`YYYY-MM-DD`) */
    air_date?: string | null;
}

export interface TmdbEpisode {
    episode_number: number;
    season_number?: number;
    name?: string;
    overview?: string;
    /** As on a title: `overview` is the show's own language's. */
    aurora_original_overview?: true;
    still_path?: string | null;
    air_date?: string;
    vote_average?: number;
    vote_count?: number;
    runtime?: number | null;
}

export interface TmdbSeasonDetails {
    season_number?: number;
    overview?: string;
    /** The season's own poster; distinct from the show poster on most shows */
    poster_path?: string | null;
    episodes?: TmdbEpisode[];
}

/** One entry of a TV details payload's `seasons[]` summary list */
export interface TmdbSeasonSummary {
    season_number?: number;
    episode_count?: number;
    air_date?: string | null;
    poster_path?: string | null;
}

/** One credit from /person/{id} combined_credits (cast or crew) */
export interface TmdbPersonCredit {
    id: number;
    media_type?: string;
    /** Movie credits */
    title?: string;
    original_title?: string;
    release_date?: string;
    /** TV credits */
    name?: string;
    original_name?: string;
    first_air_date?: string;
    /** Acting credits (cast array) */
    character?: string;
    /** Crew credits (crew array) — e.g. "Director" / "Directing" */
    job?: string;
    department?: string;
    poster_path?: string | null;
    vote_count?: number;
    popularity?: number;
}

export interface TmdbPersonDetails {
    id: number;
    name?: string;
    biography?: string;
    birthday?: string | null;
    deathday?: string | null;
    place_of_birth?: string | null;
    profile_path?: string | null;
    combined_credits?: {
        cast?: TmdbPersonCredit[];
        crew?: TmdbPersonCredit[];
    };
}

export type TmdbDetails = TmdbMovieDetails | TmdbTvDetails;

/** Input for the enrichment orchestrator */
export interface TmdbEnrichmentQuery {
    /** Provider-supplied TMDB id — trusted fully when valid */
    tmdbId?: number | string | null;
    title: string;
    /** Original title, often cleaner than the display title */
    originalTitle?: string | null;
    /** Release year used to disambiguate fuzzy matches */
    year?: number | null;
    /**
     * C204 c: the provider's own sheet (Xtream `get_vod_info` `info`), read
     * only by `providerSheetFacts` to part namesakes the search leaves tied.
     */
    providerSheet?: unknown;
    /** C204 c: the poster the provider's list shows, the last tie-breaker. */
    providerPoster?: string | null;
    /** The item as its list names it: its label tells the title's language. */
    matchIdentity?: { title?: string | null };
    /**
     * 5-FICHES-F4: told a show's number before its page is asked, so what
     * needs only that number is asked beside the page: the one its card
     * already has, `providerShowId`, then the one the search (or the user)
     * matched — most often the same. Never `tmdbId`.
     */
    onShowMatched?: (tmdbId: number) => void;
    /**
     * Told when TMDB could not be asked (the line down, its limit, the key):
     * the `null` that comes back then says nothing of the title.
     */
    onUnanswered?: () => void;
    /**
     * A show's number as its provider's sheet gives it, which may be another
     * title's: its page is asked beside the search, and shown without it only
     * when it bears the very name and year asked. Never trusted like
     * `tmdbId`.
     */
    providerShowId?: number | string | null;
}
