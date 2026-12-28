import {
    type DownloadMetadataPerson,
    extractYear,
    type PcLibraryFile,
} from '@iptvnator/shared/interfaces';
import {
    isGenericEpisodeTitle,
    type TmdbCollectionRef,
} from '@iptvnator/shared/tmdb';
import {
    enrichedCast,
    fullCast,
    fullTvCast,
} from '@iptvnator/shared/tmdb/credits';
import {
    tmdbBackdropUrl,
    tmdbPosterUrl,
    tmdbStillUrl,
} from '../tmdb/tmdb-config';
import type {
    TmdbMovieDetails,
    TmdbSeasonDetails,
    TmdbTvDetails,
} from '../tmdb/tmdb.types';

/** A film or a series of « Mes fichiers », as its files name it. */
export interface PcLibraryTmdbTitle {
    readonly kind: 'film' | 'series';
    readonly key: string;
    readonly title: string;
    readonly year?: number;
    /** From the `.nfo`: the film's number, or the series'. */
    readonly tmdbId?: number;
    /** The seasons on the disk, alone asked. Absent: all those TMDB lists. */
    readonly seasons?: readonly number[];
    /** The film's own length: it tells it from those named almost alike. */
    readonly durationSeconds?: number;
}

/** What TMDB is asked of a title of the list. */
export function pcLibraryTmdbTitle({
    file,
    key,
    kind,
    title,
    tmdbId,
    year,
}: Omit<PcLibraryTmdbTitle, 'durationSeconds' | 'seasons'> & {
    readonly file?: PcLibraryFile;
}): PcLibraryTmdbTitle {
    const durationSeconds = file?.durationSeconds;
    return { durationSeconds, key, kind, title, tmdbId, year };
}

export interface PcLibraryTmdbEpisode {
    readonly title?: string;
    readonly plot?: string;
    readonly stillUrl?: string;
}

/** By « S01E02 ». */
export type PcLibraryTmdbEpisodes = Readonly<
    Record<string, PcLibraryTmdbEpisode>
>;

/** What TMDB says of a title; a field it does not know is absent. */
export interface PcLibraryTmdb {
    readonly tmdbId?: number;
    readonly title?: string;
    readonly originalTitle?: string;
    /** Of its first release, or of a series' first episode. */
    readonly year?: number;
    readonly posterUrl?: string;
    readonly backdropUrl?: string;
    readonly plot?: string;
    readonly rating?: number;
    readonly genres?: readonly string[];
    readonly cast?: readonly DownloadMetadataPerson[];
    readonly durationMinutes?: number;
    readonly episodes?: PcLibraryTmdbEpisodes;
}

/** A title's page, and what its episodes are asked with. */
export interface PcLibraryTmdbPage {
    readonly tmdbId: number;
    readonly seasons: readonly number[];
    /** The saga of a film that is of one. */
    readonly saga?: TmdbCollectionRef;
    readonly shown: PcLibraryTmdb;
}

/** « Épisode 3 »: TMDB's stand-in for a name, in French. */
const FRENCH_STAND_IN = /^[ée]pisode\s*\d+$/i;

function said(text: string | null | undefined): string | undefined {
    return text?.trim() || undefined;
}

/** The fields TMDB filled, without the empty ones. */
function filled<T extends object>(fields: T): T {
    const kept = { ...fields };
    for (const name of Object.keys(kept) as (keyof T)[]) {
        if (kept[name] === undefined) delete kept[name];
    }
    return kept;
}

function people(
    cast: ReturnType<typeof enrichedCast>
): readonly DownloadMetadataPerson[] | undefined {
    if (cast.length === 0) return undefined;
    return cast.map(({ name, character, profileUrl, tmdbPersonId }) =>
        filled({
            tmdbPersonId,
            name,
            role: character,
            profileUrl: profileUrl ?? undefined,
        })
    );
}

function names(genres: TmdbMovieDetails['genres']): string[] | undefined {
    const named = (genres ?? []).map(({ name }) => name).filter(Boolean);
    return named.length > 0 ? named : undefined;
}

/** A film's or a series' page, as its sheet shows it. */
export function pcLibraryTmdbPage(
    kind: PcLibraryTmdbTitle['kind'],
    details: TmdbMovieDetails | TmdbTvDetails
): PcLibraryTmdbPage {
    const film = details as TmdbMovieDetails;
    const series = details as TmdbTvDetails;
    const { vote_average: average, vote_count: votes } = details;
    const saga = kind === 'film' ? film.belongs_to_collection : null;
    return {
        tmdbId: details.id,
        ...(saga?.id ? { saga: { id: saga.id, name: saga.name } } : {}),
        seasons: (series.seasons ?? [])
            .map((season) => season.season_number)
            .filter((season): season is number => season !== undefined),
        shown: filled({
            tmdbId: details.id,
            title: said(kind === 'film' ? film.title : series.name),
            originalTitle: said(
                kind === 'film' ? film.original_title : series.original_name
            ),
            year:
                extractYear(
                    kind === 'film' ? film.release_date : series.first_air_date
                ) ?? undefined,
            posterUrl: tmdbPosterUrl(details.poster_path) ?? undefined,
            backdropUrl: tmdbBackdropUrl(details.backdrop_path) ?? undefined,
            plot: said(details.overview),
            rating:
                average && votes ? Math.round(average * 10) / 10 : undefined,
            genres: names(details.genres),
            cast: people(
                enrichedCast(
                    kind === 'film'
                        ? fullCast(film.credits)
                        : fullTvCast(series)
                )
            ),
            durationMinutes:
                kind === 'film' ? film.runtime || undefined : undefined,
        }),
    };
}

export function pcLibraryEpisodeCode(season: number, episode: number): string {
    const two = (value: number) => String(value).padStart(2, '0');
    return `S${two(season)}E${two(episode)}`;
}

/** A season's episodes; one TMDB only numbers keeps the name of its file. */
export function pcLibraryTmdbEpisodes(
    season: number,
    details: TmdbSeasonDetails
): PcLibraryTmdbEpisodes {
    const episodes: Record<string, PcLibraryTmdbEpisode> = {};
    for (const episode of details.episodes ?? []) {
        const name = said(episode.name);
        const standIn =
            isGenericEpisodeTitle(name) || FRENCH_STAND_IN.test(name ?? '');
        episodes[pcLibraryEpisodeCode(season, episode.episode_number)] = filled(
            {
                title: standIn ? undefined : name,
                plot: said(episode.overview),
                stillUrl: tmdbStillUrl(episode.still_path) ?? undefined,
            }
        );
    }
    return episodes;
}
