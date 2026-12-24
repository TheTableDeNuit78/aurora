import {
    XtreamSerieEpisode,
    XtreamSerieEpisodeInfo,
} from '@iptvnator/shared/interfaces';
import { episodeOwnName } from '@iptvnator/shared/m3u-utils';
import { tmdbStillUrl } from './tmdb-config';
import { shownOverview } from './tmdb-overview-merge';
import { TmdbEpisode } from './tmdb.types';
import { isGenericEpisodeTitle } from '@iptvnator/shared/tmdb';

/**
 * Field-level merge of TMDB season data into an episode list (shared by
 * Xtream serial details and the Stalker series view, which map episodes to
 * the same `XtreamSerieEpisode` shape). Matching is by episode number.
 *
 * TMDB wins for editorial fields (real episode names, overviews, stills),
 * the provider keeps everything stream-related. Episodes without a TMDB
 * counterpart pass through untouched, so partial/missing TMDB data can
 * never degrade the list.
 */

function episodeInfoOf(
    episode: XtreamSerieEpisode
): Partial<XtreamSerieEpisodeInfo> {
    return !episode.info || Array.isArray(episode.info) ? {} : episode.info;
}

/** A runtime the provider sent: seconds, or a duration string that is not all zeros ("00:00:00"). */
function hasProviderRuntime(info: Partial<XtreamSerieEpisodeInfo>): boolean {
    return Number(info.duration_secs) > 0 || /[1-9]/.test(info.duration ?? '');
}

/**
 * A provider title that names nothing: a placeholder (« Episode 4 »), or only
 * the series and the number again (« NF - Lost in Space - S01E04 », defect
 * #27, 21 Nov 2026). In a flat collection the season is a grouping key: no
 * code there counts as the number.
 */
function hasNoOwnName(
    episode: XtreamSerieEpisode,
    seriesTitle: string | null | undefined
): boolean {
    return (
        isGenericEpisodeTitle(episode.title) ||
        !episodeOwnName(
            episode.title,
            seriesTitle,
            episode.seasonUnknown ? null : episode.season,
            episode.episode_num
        )
    );
}

export function mergeEpisodesWithTmdb(
    episodes: readonly XtreamSerieEpisode[],
    tmdbEpisodes: readonly TmdbEpisode[],
    seriesTitle?: string | null
): XtreamSerieEpisode[] {
    if (!tmdbEpisodes.length) {
        return [...episodes];
    }

    const byNumber = new Map(
        tmdbEpisodes.map((episode) => [episode.episode_number, episode])
    );

    return episodes.map((episode) => {
        const tmdb = byNumber.get(Number(episode.episode_num));
        if (!tmdb) {
            return episode;
        }

        const info = episodeInfoOf(episode);
        const still = tmdbStillUrl(tmdb.still_path);
        const rating =
            tmdb.vote_average && tmdb.vote_average > 0
                ? Math.round(tmdb.vote_average * 10) / 10
                : null;

        return {
            ...episode,
            // Real episode names beat generic "Episode 4" placeholders and
            // titles that only repeat the series and the number, but a
            // meaningful provider title is kept
            title:
                tmdb.name && hasNoOwnName(episode, seriesTitle)
                    ? tmdb.name
                    : episode.title,
            info: {
                ...info,
                ...(tmdb.overview?.trim()
                    ? { plot: shownOverview(tmdb, info.plot ?? '') }
                    : {}),
                ...(still ? { movie_image: still } : {}),
                releasedate: info.releasedate || (tmdb.air_date ?? ''),
                // Most Stalker portals send no runtime; TMDB's fills the
                // episode meta line. A provider runtime always wins.
                ...(!hasProviderRuntime(info) && (tmdb.runtime ?? 0) > 0
                    ? { duration_secs: Number(tmdb.runtime) * 60 }
                    : {}),
                ...(info.rating === undefined && rating !== null
                    ? { rating }
                    : {}),
            },
        };
    });
}
