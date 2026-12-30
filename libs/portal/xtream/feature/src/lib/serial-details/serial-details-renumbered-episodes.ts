import type {
    PlaybackPositionData,
    XtreamSerieEpisode,
} from '@iptvnator/shared/interfaces';

/** The series on screen: its number, and its episodes by season. */
export interface SeriesEpisodes {
    readonly series_id?: number | string;
    readonly episodes?: Record<string, XtreamSerieEpisode[]> | null;
}

/**
 * Ideas 126 and 159: the positions of a series found again under another
 * number still name its old episodes. Shown on the episode of the same season
 * and number from the first opening; the PC writes the new numbers once the
 * sheet is kept (`series-episode-renumber.ts`). The same map when every
 * position has its episode: nothing is drawn again.
 */
export function positionsOnEpisodes(
    positions: Map<number, PlaybackPositionData>,
    series: SeriesEpisodes | null | undefined
): Map<number, PlaybackPositionData> {
    if (positions.size === 0 || !series?.episodes) return positions;
    const ids = new Set<number>();
    const byNumber = new Map<string, number | null>();
    for (const episodes of Object.values(series.episodes)) {
        for (const episode of episodes) {
            const id = Number(episode.id);
            const key = `${Number(episode.season)}:${Number(episode.episode_num)}`;
            ids.add(id);
            byNumber.set(key, byNumber.has(key) ? null : id);
        }
    }

    let shown = positions;
    for (const [id, position] of positions) {
        // Those of the series the page just left are never this one's.
        if (ids.has(id) || position.seriesXtreamId !== Number(series.series_id))
            continue;
        const episode = byNumber.get(
            `${position.seasonNumber}:${position.episodeNumber}`
        );
        // None, two of the same number, or one begun under its new number.
        if (!episode || positions.has(episode)) continue;
        if (shown === positions) shown = new Map(positions);
        shown.delete(id);
        shown.set(episode, { ...position, contentXtreamId: episode });
    }
    return shown;
}
