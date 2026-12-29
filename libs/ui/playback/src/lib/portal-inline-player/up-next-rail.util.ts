import {
    getPortalPlaybackProgressPercent,
    isPortalPlaybackWatched,
} from '@iptvnator/portal/shared/util';
import type { PlaybackPositionData } from '@iptvnator/shared/interfaces';
import { inlineEpisodeOwnName } from './inline-player-heading';
import {
    formatSeriesEpisodeLabel,
    type SeriesPlaybackEpisodeLike,
} from './series-playback-navigation';

/**
 * Episode entry rendered by the "Up Next" side rail next to the inline
 * series player. Carries the host's raw episode object so selection can be
 * routed back through the host's existing episode-play flow without an
 * id lookup.
 */
export interface UpNextRailItem<TEpisode = unknown> {
    id: number;
    /** `SxxEyy` label. */
    label: string;
    /** Number inside its season, the fallback tile when there is no still. */
    episodeNumber: number;
    /** The provider's title as it is, what the pick carries to the player. */
    title: string;
    /**
     * The episode's own name, as on the series sheet: `title` without the
     * series' name nor the code that repeats its number; '' when nothing is
     * left (the row then writes « Épisode 2 »).
     */
    name: string;
    thumbnailUrl: string | null;
    /** Watch progress in percent (0–100); null when never started. */
    progressPercent: number | null;
    /** Watched (≥90 %) per the shared portal progress rule. */
    watched: boolean;
    isPlaying: boolean;
    episode: TEpisode;
}

interface UpNextEpisodeLike extends SeriesPlaybackEpisodeLike {
    info?: { movie_image?: string } | unknown[];
}

export interface BuildUpNextRailItemsOptions<
    TEpisode extends UpNextEpisodeLike,
> {
    episodesBySeason: Record<string, readonly TEpisode[]> | null | undefined;
    /** Id of the episode currently playing inline; no rail without one. */
    currentEpisodeId: string | number | null | undefined;
    playbackPositions?: ReadonlyMap<number, PlaybackPositionData> | null;
    /** Max entries from the playing episode on, the playing one included. */
    limit?: number;
    /** Max episodes kept before the playing one (S2-8, C189). */
    earlierLimit?: number;
    /** The series' name as shown; its episodes' titles may repeat it. */
    seriesTitle?: string | null;
    /** The provider's own name for the series, when it is another. */
    seriesProviderName?: string | null;
}

const DEFAULT_LIMIT = 12;
/**
 * C189 b (Hugo, 29 Nov 2026 at 02:27: « 189b »): a provider can put a long
 * anime in one « season » of 1 000 episodes, and every earlier one above the
 * playing row would be that many rows refreshed at each progress update.
 * Fifty cover two seasons of a usual series; the sheet lists every episode.
 */
const DEFAULT_EARLIER_LIMIT = 50;

/**
 * Builds the "Up Next" list for the inline series player: the episodes
 * before the playing one (50 at most), the playing episode (highlighted), then the rest
 * of its season and a spillover into the following seasons, with
 * per-episode watch progress.
 *
 * S2-8 (Hugo, 28 Nov 2026 at 20:38: « quand je clique sur l'épisode 3,
 * l'épisode 1 et 2 est masqué. Donc je peux pas revenir dessus. J'aimerais
 * bien qu'on garde l'épisode 1 ou 2, enfin tout ce qui est avant »): the
 * list used to start at the playing episode.
 */
export function buildUpNextRailItems<TEpisode extends UpNextEpisodeLike>({
    episodesBySeason,
    currentEpisodeId,
    playbackPositions,
    limit = DEFAULT_LIMIT,
    earlierLimit = DEFAULT_EARLIER_LIMIT,
    seriesTitle,
    seriesProviderName,
}: BuildUpNextRailItemsOptions<TEpisode>): UpNextRailItem<TEpisode>[] {
    if (
        !episodesBySeason ||
        currentEpisodeId === null ||
        currentEpisodeId === undefined
    ) {
        return [];
    }

    const flattened = flattenSeasons(episodesBySeason);
    const currentIndex = flattened.findIndex(
        ({ episode }) => Number(episode.id) === Number(currentEpisodeId)
    );
    if (currentIndex < 0) {
        return [];
    }

    const start = Math.max(0, currentIndex - earlierLimit);
    return flattened
        .slice(start, currentIndex + limit)
        .map(({ episode, seasonNumber, episodeNumber }, index) =>
            buildEpisodeRow(episode, {
                seasonNumber,
                episodeNumber,
                isPlaying: start + index === currentIndex,
                playbackPositions,
                seriesTitle,
                seriesProviderName,
            })
        );
}

/** What an episode's row reads besides the episode itself. */
export interface EpisodeRowContext {
    seasonNumber: number;
    episodeNumber: number;
    isPlaying: boolean;
    playbackPositions?: ReadonlyMap<number, PlaybackPositionData> | null;
    seriesTitle?: string | null;
    seriesProviderName?: string | null;
}

/**
 * One episode's row, the same in the rail and in the fullscreen panel
 * (`buildFullscreenEpisodePanelSeasons`), so the player's two lists never
 * name or mark an episode differently.
 */
export function buildEpisodeRow<TEpisode extends UpNextEpisodeLike>(
    episode: TEpisode,
    {
        seasonNumber,
        episodeNumber,
        isPlaying,
        playbackPositions,
        seriesTitle,
        seriesProviderName,
    }: EpisodeRowContext
): UpNextRailItem<TEpisode> {
    const id = Number(episode.id);
    const position = playbackPositions?.get(id);
    const label = formatSeriesEpisodeLabel(
        seasonNumber,
        episodeNumber,
        episode.seasonUnknown
    );
    const title = episode.title?.trim() ?? '';

    return {
        id,
        label,
        episodeNumber,
        title,
        name: inlineEpisodeOwnName(
            {
                label,
                title,
                // A flat collection has no season a « S09 » could repeat.
                seasonNumber: episode.seasonUnknown ? Number.NaN : seasonNumber,
                episodeNumber,
            },
            seriesTitle?.trim() ?? '',
            seriesProviderName?.trim() ?? ''
        ),
        thumbnailUrl: getEpisodeThumbnail(episode),
        progressPercent: getProgressPercent(position),
        watched: isPortalPlaybackWatched(position),
        isPlaying,
        episode,
    };
}

interface FlattenedEpisode<TEpisode> {
    episode: TEpisode;
    seasonNumber: number;
    episodeNumber: number;
}

/**
 * Flattens the season map into playback order. Season keys are sorted
 * numerically when possible (object key order is not reliable for numeric
 * strings mixed with names); non-numeric keys keep their insertion order
 * after the numeric ones.
 */
function flattenSeasons<TEpisode extends UpNextEpisodeLike>(
    episodesBySeason: Record<string, readonly TEpisode[]>
): FlattenedEpisode<TEpisode>[] {
    interface SeasonEntry {
        seasonKey: string;
        episodes: readonly TEpisode[];
        entryIndex: number;
    }

    const entries: SeasonEntry[] = Object.entries(episodesBySeason).map(
        ([seasonKey, episodes], entryIndex) => ({
            seasonKey,
            episodes,
            entryIndex,
        })
    );

    entries.sort((a, b) => {
        const aNumber = Number(a.seasonKey);
        const bNumber = Number(b.seasonKey);
        const aNumeric = Number.isFinite(aNumber);
        const bNumeric = Number.isFinite(bNumber);
        if (aNumeric && bNumeric) {
            return aNumber - bNumber;
        }
        if (aNumeric !== bNumeric) {
            return aNumeric ? -1 : 1;
        }
        return a.entryIndex - b.entryIndex;
    });

    // No Array.flatMap: the e2e build config targets a lib without it.
    const flattened: FlattenedEpisode<TEpisode>[] = [];
    for (const { seasonKey, episodes } of entries) {
        episodes.forEach((episode: TEpisode, episodeIndex: number) => {
            flattened.push({
                episode,
                seasonNumber: Number(episode.season) || Number(seasonKey) || 0,
                episodeNumber: Number(episode.episode_num) || episodeIndex + 1,
            });
        });
    }
    return flattened;
}

function getEpisodeThumbnail(episode: UpNextEpisodeLike): string | null {
    const info = episode.info;
    if (!info || Array.isArray(info)) {
        return null;
    }

    const url = info.movie_image;
    return url && /^https?:/i.test(url) ? url : null;
}

function getProgressPercent(
    position: PlaybackPositionData | undefined
): number | null {
    if (!position || !position.positionSeconds) {
        return null;
    }

    const percent = getPortalPlaybackProgressPercent(position);
    return percent > 0 ? percent : null;
}
