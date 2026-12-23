import { isExtrasSeason } from '@iptvnator/portal/shared/util';
import type { ResolvedPortalPlayback } from '@iptvnator/shared/interfaces';

export interface SeriesEpisodeMetadata {
    label: string;
    seasonNumber: number;
    episodeNumber: number;
    title?: string;
}

export interface SeriesPlaybackNavigation {
    canPrevious: boolean;
    canNext: boolean;
    autoplayEnabled: boolean;
}

export interface SeriesPlaybackEpisodeState<TEpisode> {
    seasonKey: string;
    seasonNumber: number;
    episodeNumber: number;
    episode: TEpisode;
    previous: TEpisode | null;
    next: TEpisode | null;
    /** `next` is of a later season than the one that should follow. */
    seasonMissing?: boolean;
}

export interface SeriesPlaybackEpisodeLike {
    seasonUnknown?: boolean;
    id: string | number;
    season?: string | number;
    episode_num?: string | number;
    title?: string;
}

export interface ResolveSeriesPlaybackEpisodeStateOptions<
    TEpisode extends SeriesPlaybackEpisodeLike,
> {
    episodesBySeason: Record<string, readonly TEpisode[]> | null | undefined;
    currentEpisodeId: string | number | null | undefined;
    fallbackSeasonNumber?: number;
    fallbackEpisodeNumber?: number;
}

/**
 * The seasons in playback order: numbered ones first, by their number (object
 * key order is not reliable for numeric strings mixed with names), then the
 * named ones, as the provider lists them.
 */
export function seasonsInPlaybackOrder<TEpisode>(
    episodesBySeason: Record<string, readonly TEpisode[]>
): [seasonKey: string, episodes: readonly TEpisode[]][] {
    // Array.sort is stable: two named seasons keep their order.
    return Object.entries(episodesBySeason).sort(([a], [b]) => {
        const [aNumeric, bNumeric] = [a, b].map((key) =>
            Number.isFinite(Number(key))
        );
        if (aNumeric && bNumeric) {
            return Number(a) - Number(b);
        }
        return Number(bNumeric) - Number(aNumeric);
    });
}

/**
 * The episodes before and after one. A season's last episode goes on to the
 * first one of the next season that has any, and back (idea 27). Extras
 * (season 0) stand apart: they neither follow a season nor lead to one. When
 * the provider lacks the season in between (1, then 3), `seasonMissing`: Next
 * goes there, nothing starts it by itself.
 */
export function episodesAround<TEpisode extends SeriesPlaybackEpisodeLike>(
    episodesBySeason: Record<string, readonly TEpisode[]>,
    seasonKey: string,
    episodeIndex: number
): Pick<
    SeriesPlaybackEpisodeState<TEpisode>,
    'previous' | 'next' | 'seasonMissing'
> {
    const episodes = episodesBySeason[seasonKey] ?? [];
    let previous = episodes[episodeIndex - 1] ?? null;
    const next = episodes[episodeIndex + 1] ?? null;
    if ((previous && next) || isExtrasSeason(seasonKey, episodes)) {
        return { previous, next };
    }
    const seasons = seasonsInPlaybackOrder(episodesBySeason).filter(
        ([key, list]) => list.length > 0 && !isExtrasSeason(key, list)
    );
    const index = seasons.findIndex(([key]) => key === seasonKey);
    const before = seasons[index - 1]?.[1];
    previous ??= before?.[before.length - 1] ?? null;
    if (next) return { previous, next };
    const after = seasons[index + 1];
    return {
        previous,
        next: after?.[1][0] ?? null,
        // A season with a name has no number to compare: it follows.
        seasonMissing: Number(after?.[0]) - Number(seasonKey) > 1,
    };
}

export function formatSeriesEpisodeLabel(
    seasonNumber: number,
    episodeNumber: number,
    seasonUnknown = false
): string {
    return `${seasonUnknown ? '' : `S${padSeriesNumber(seasonNumber)}`}E${padSeriesNumber(episodeNumber)}`;
}

/** The episode state of an inline playback, when it plays an episode of these seasons. */
export function inlineSeriesEpisodeState<
    TEpisode extends SeriesPlaybackEpisodeLike,
>(
    playback: ResolvedPortalPlayback | null,
    episodesBySeason: ResolveSeriesPlaybackEpisodeStateOptions<TEpisode>['episodesBySeason']
): SeriesPlaybackEpisodeState<TEpisode> | null {
    const info = playback?.contentInfo;
    if (
        !episodesBySeason ||
        info?.contentType !== 'episode' ||
        info.contentXtreamId === undefined
    ) {
        return null;
    }
    return resolveSeriesPlaybackEpisodeState({
        episodesBySeason,
        currentEpisodeId: info.contentXtreamId,
        fallbackSeasonNumber: info.seasonNumber,
        fallbackEpisodeNumber: info.episodeNumber,
    });
}

export function resolveSeriesPlaybackEpisodeState<
    TEpisode extends SeriesPlaybackEpisodeLike,
>({
    episodesBySeason,
    currentEpisodeId,
    fallbackSeasonNumber,
    fallbackEpisodeNumber,
}: ResolveSeriesPlaybackEpisodeStateOptions<TEpisode>): SeriesPlaybackEpisodeState<TEpisode> | null {
    if (
        !episodesBySeason ||
        currentEpisodeId === null ||
        currentEpisodeId === undefined
    ) {
        return null;
    }

    for (const [seasonKey, episodes] of Object.entries(episodesBySeason)) {
        const episodeIndex = episodes.findIndex(
            (episode) => Number(episode.id) === Number(currentEpisodeId)
        );
        if (episodeIndex < 0) {
            continue;
        }

        const episode = episodes[episodeIndex];
        const seasonNumber =
            Number(episode.season) ||
            Number(seasonKey) ||
            fallbackSeasonNumber ||
            0;
        const episodeNumber =
            Number(episode.episode_num) ||
            fallbackEpisodeNumber ||
            episodeIndex + 1;

        return {
            seasonKey,
            seasonNumber,
            episodeNumber,
            episode,
            ...episodesAround(episodesBySeason, seasonKey, episodeIndex),
        };
    }

    return null;
}

export function getSeriesEpisodeMetadata<
    TEpisode extends SeriesPlaybackEpisodeLike,
>(
    state: SeriesPlaybackEpisodeState<TEpisode> | null
): SeriesEpisodeMetadata | null {
    if (!state) {
        return null;
    }

    return {
        label: formatSeriesEpisodeLabel(
            state.seasonNumber,
            state.episodeNumber,
            state.episode.seasonUnknown
        ),
        seasonNumber: state.seasonNumber,
        episodeNumber: state.episodeNumber,
        title: state.episode.title,
    };
}

export function getSeriesPlaybackNavigation(
    state: SeriesPlaybackEpisodeState<unknown> | null,
    autoplayEnabled = true
): SeriesPlaybackNavigation | null {
    if (!state) {
        return null;
    }

    return {
        canPrevious: Boolean(state.previous),
        canNext: Boolean(state.next),
        autoplayEnabled: autoplayEnabled && !state.seasonMissing,
    };
}

function padSeriesNumber(value: number): string {
    const normalized = Number.isFinite(value) && value > 0 ? value : 0;
    return String(normalized).padStart(2, '0');
}
