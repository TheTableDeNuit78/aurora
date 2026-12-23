import { computed, type ElementRef, type Signal } from '@angular/core';
import { getSeriesNextUp } from '@iptvnator/portal/shared/util';
import type {
    PlaybackPositionData,
    XtreamSerieEpisode,
} from '@iptvnator/shared/interfaces';

/** The rows a season shows without scrolling far: an episode past them is far. */
export const FAR_EPISODE_ROWS = 8;

/** The episode « Go to episode 143 » leads to. */
export interface FarEpisode {
    readonly id: number;
    readonly number: number;
}

/**
 * APK-MOBILE.md, 3.35: a series of 200 episodes opened on its first one, and
 * the episode to go on with was fifty screens down. The one the series goes on
 * from — playing, else « Reprendre »'s own (`getSeriesNextUp`), else the last
 * one once all are watched — when it is far down the season shown; null when
 * it is near the top, in another season, or when nothing was played.
 */
export function farEpisode(options: {
    /** The season shown, in the order of its rows. */
    readonly episodes: readonly XtreamSerieEpisode[];
    readonly seasons: Readonly<Record<string, readonly XtreamSerieEpisode[]>>;
    readonly playbackPositions: ReadonlyMap<number, PlaybackPositionData>;
    readonly playingEpisodeId: number | null;
}): FarEpisode | null {
    const { episodes, playingEpisodeId } = options;
    if (episodes.length <= FAR_EPISODE_ROWS) {
        return null;
    }
    const id = playingEpisodeId ?? nextEpisodeId(options);
    const row = episodes.findIndex((episode) => Number(episode.id) === id);
    return id !== null && row >= FAR_EPISODE_ROWS
        ? { id, number: Number(episodes[row].episode_num) || row + 1 }
        : null;
}

/** `farEpisode` of the season a list shows, followed as it changes. */
export function createFarEpisode(list: {
    readonly selectedSeasonEpisodes: () => readonly XtreamSerieEpisode[];
    readonly seasons: () => Record<string, XtreamSerieEpisode[]>;
    readonly playbackPositions: () => Map<number, PlaybackPositionData>;
    readonly playingEpisodeId: () => number | null;
}): Signal<FarEpisode | null> {
    return computed(() =>
        farEpisode({
            episodes: list.selectedSeasonEpisodes(),
            seasons: list.seasons(),
            playbackPositions: list.playbackPositions(),
            playingEpisodeId: list.playingEpisodeId(),
        })
    );
}

/** An episode's row, brought to the middle of the screen. */
export function showEpisodeRow(
    list: ElementRef<HTMLElement>,
    episodeId: number | null,
    behavior?: ScrollBehavior
): void {
    const row = list.nativeElement.querySelector(
        `[data-episode-id="${episodeId}"]`
    );
    row?.scrollIntoView({ block: 'center', behavior });
}

function nextEpisodeId(
    request: Parameters<typeof getSeriesNextUp>[0]
): number | null {
    const next = getSeriesNextUp(request);
    if (!next) {
        return null;
    }
    const entry = next.kind === 'caught-up' ? next.last : next.entry;
    return Number(entry.episode.id);
}
