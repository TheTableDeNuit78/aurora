import type { XtreamPlaylistData } from '@iptvnator/portal/xtream/data-access';
import {
    isPortalPlaybackInProgress,
    isPortalPlaybackWatched,
} from '@iptvnator/portal/shared/util';
import { castQueueItem } from '@iptvnator/services';
import type {
    CastQueueItem,
    PlaybackPositionData,
    XtreamSerieEpisode,
} from '@iptvnator/shared/interfaces';
import { episodeOwnName } from '@iptvnator/shared/m3u-utils';
import { formatSeriesEpisodeLabel } from '@iptvnator/ui/playback';
import type { XtreamSerieDetailsView } from './serial-details-playback.service';
import { buildSerialEpisodePlayback } from './serial-episode-playback';

export interface SerialTvQueueRequest {
    readonly playlist: Pick<
        XtreamPlaylistData,
        'id' | 'userAgent' | 'referrer' | 'origin'
    >;
    readonly selectedItem: XtreamSerieDetailsView;
    /** The episode Hugo sent: the run starts there. */
    readonly episode: XtreamSerieEpisode;
    readonly positions: ReadonlyMap<number, PlaybackPositionData>;
    readonly streamUrlOf: (episode: XtreamSerieEpisode) => string;
}

/**
 * What goes to the TV for « Sur la télé » on an episode (C228 d; Hugo, 30 Nov
 * 2026 at 18:24: « jenvoie un episode et ca enchaine »): that episode, then
 * every next one of the series in order — the next season after the last
 * episode of one, where the PC's player stops at the season's end. The first
 * resumes where it was left; a next one resumes where it was left if it was
 * started and not finished, else from the start. Each carries its own
 * `contentInfo`, so its position and « vu » are saved as on the PC.
 */
export function buildSerialTvQueue(
    request: SerialTvQueueRequest
): CastQueueItem[] {
    const { playlist, selectedItem, episode, positions } = request;
    const seasons = Object.entries(selectedItem.episodes ?? {})
        .filter(([, episodes]) => Array.isArray(episodes))
        .sort(([a], [b]) => seasonOrder(a) - seasonOrder(b));
    // No `flatMap`: the web build targets a library without it.
    const run: XtreamSerieEpisode[] = [];
    for (const [, episodes] of seasons) run.push(...episodes);
    const start = run.findIndex(
        (candidate) => Number(candidate.id) === Number(episode.id)
    );
    if (start < 0) return [];
    const seriesName = selectedItem.info?.name?.trim() || episode.title;
    return run.slice(start).map((item, index) => {
        const position = positions.get(Number(item.id));
        const resume =
            index === 0
                ? !isPortalPlaybackWatched(position)
                : isPortalPlaybackInProgress(position);
        const { playback } = buildSerialEpisodePlayback({
            playlist,
            selectedItem,
            episode: item,
            streamUrl: request.streamUrlOf(item),
            startTime: resume ? position?.positionSeconds : undefined,
        });
        const label = formatSeriesEpisodeLabel(
            Number(item.season) || 0,
            Number(item.episode_num) || 0,
            item.seasonUnknown
        );
        const own = episodeOwnName(
            item.title,
            selectedItem.info?.name,
            item.seasonUnknown ? null : item.season,
            item.episode_num
        );
        return {
            ...castQueueItem(
                { ...playback, title: seriesName },
                {
                    subtitle: own ? `${label} · ${own}` : label,
                    durationSeconds: position?.durationSeconds ?? null,
                }
            ),
        };
    });
}

/** Seasons in number order; a key that is not a number goes last. */
function seasonOrder(key: string): number {
    const value = Number(key);
    return Number.isFinite(value) ? value : Number.MAX_SAFE_INTEGER;
}
