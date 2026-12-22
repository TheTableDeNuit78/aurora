import type { XtreamPlaylistData } from '@iptvnator/portal/xtream/data-access';
import {
    isPortalPlaybackInProgress,
    isPortalPlaybackWatched,
} from '@iptvnator/portal/shared/util';
import { castQueueItem } from '@iptvnator/services';
import {
    AURORA_TV_MAX_QUEUE,
    type CastQueueItem,
    type PlaybackPositionData,
    type XtreamSerieEpisode,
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

/** The series sent to the TV, and the episode that plays first. */
export interface SerialTvRun {
    readonly queue: CastQueueItem[];
    readonly index: number;
}

/**
 * What goes to the TV for « Sur la télé » on an episode (C228 d; Hugo, 30 Nov
 * 2026 at 18:24: « jenvoie un episode et ca enchaine »): the series' episodes
 * in order — the next season after the last episode of one, where the PC's
 * player stops at the season's end —, `index` on the one sent: it plays, then
 * the next ones. The earlier ones go too, for the bar's « Épisodes » list
 * (C272 a; Hugo, 1 Dec. 2026 at 13:49: « voir le nombre d'épisode et les
 * saisons et choisir lequel je veux et voir l'avancement de la serie »), each
 * with its « seen ». The one sent resumes where it was left; another resumes
 * where it was left if it was started and not finished, else from the start.
 * Each carries its own `contentInfo`, so its position and « vu » are saved as
 * on the PC. A series longer than the phone's limit (`AURORA_TV_MAX_QUEUE`)
 * sends the part that holds the one sent, from its season's first episode.
 */
export function buildSerialTvRun(request: SerialTvQueueRequest): SerialTvRun {
    const { selectedItem, episode } = request;
    const seasons = Object.entries(selectedItem.episodes ?? {})
        .filter(([, episodes]) => Array.isArray(episodes))
        .sort(([a], [b]) => seasonOrder(a) - seasonOrder(b));
    // No `flatMap`: the web build targets a library without it.
    const run: XtreamSerieEpisode[] = [];
    for (const [, episodes] of seasons) run.push(...episodes);
    const start = run.findIndex(
        (candidate) => Number(candidate.id) === Number(episode.id)
    );
    if (start < 0) return { queue: [], index: 0 };
    let from = 0;
    if (run.length > AURORA_TV_MAX_QUEUE) {
        from = run.findIndex(
            (candidate) => String(candidate.season) === String(episode.season)
        );
        if (from < 0 || start - from >= AURORA_TV_MAX_QUEUE) from = start;
    }
    const sent = start - from;
    return {
        queue: run
            .slice(from, from + AURORA_TV_MAX_QUEUE)
            .map((item, index) => queueItem(request, item, index === sent)),
        index: sent,
    };
}

/** The episode sent, then the series' next ones: the TV's run from there. */
export function buildSerialTvQueue(
    request: SerialTvQueueRequest
): CastQueueItem[] {
    const run = buildSerialTvRun(request);
    return run.queue.slice(run.index);
}

function queueItem(
    request: SerialTvQueueRequest,
    item: XtreamSerieEpisode,
    sent: boolean
): CastQueueItem {
    const { playlist, selectedItem, episode, positions } = request;
    const seriesName = selectedItem.info?.name?.trim() || episode.title;
    const position = positions.get(Number(item.id));
    const seen = isPortalPlaybackWatched(position);
    const resume = sent ? !seen : isPortalPlaybackInProgress(position);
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
        seen,
    };
}

/** Seasons in number order; a key that is not a number goes last. */
function seasonOrder(key: string): number {
    const value = Number(key);
    return Number.isFinite(value) ? value : Number.MAX_SAFE_INTEGER;
}
