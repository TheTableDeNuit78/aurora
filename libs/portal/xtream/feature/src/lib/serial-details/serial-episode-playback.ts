import {
    readStreamInfo,
    readVideoNalLengthSize,
} from '@iptvnator/portal/shared/data-access';
import type { XtreamPlaylistData } from '@iptvnator/portal/xtream/data-access';
import type {
    PlayerContentInfo,
    ResolvedPortalPlayback,
    XtreamSerieEpisode,
} from '@iptvnator/shared/interfaces';
import {
    resolveSeriesPlaybackEpisodeState,
    type SeriesPlaybackEpisodeState,
} from '@iptvnator/ui/playback';
import type { XtreamSerieDetailsView } from './serial-details-playback.service';
import type { EpisodeOfCopy } from './serial-details-other-copy';
import { knownDurationOf } from '../xtream-known-duration';

export interface SerialEpisodePlaybackRequest {
    readonly playlist: Pick<
        XtreamPlaylistData,
        'id' | 'userAgent' | 'referrer' | 'origin'
    >;
    readonly selectedItem: XtreamSerieDetailsView;
    readonly episode: XtreamSerieEpisode;
    readonly streamUrl: string;
    /** The episode's saved offset, when it has one. */
    readonly startTime: number | undefined;
    /**
     * The episode's length measured at an earlier viewing (its saved
     * position's), for the audio relay when neither the element nor its
     * probe gives one (3R-REPRISE-BANDEAU-ABSENT); without a usable one,
     * the provider's (`knownDurationOf`). Optional: the TV queue passes none.
     */
    readonly knownDurationSeconds?: number;
    /** Another copy of the series gives the file: what is said of it, its own. */
    readonly copy?: EpisodeOfCopy | null;
}

export interface SerialEpisodePlayback {
    readonly playback: ResolvedPortalPlayback;
    readonly episodeState: SeriesPlaybackEpisodeState<XtreamSerieEpisode> | null;
}

/**
 * The playback an episode of the series on screen resolves to, and its place
 * among the series' episodes for the inline player's navigation.
 */
export function buildSerialEpisodePlayback(
    request: SerialEpisodePlaybackRequest
): SerialEpisodePlayback {
    const { copy, episode, selectedItem } = request;
    const account = copy?.playlist ?? request.playlist;
    const contentInfo: PlayerContentInfo = {
        playlistId: request.playlist.id,
        contentXtreamId: Number(episode.id),
        contentType: 'episode',
        seriesXtreamId: Number(selectedItem.series_id),
        seasonNumber: Number(episode.season),
        episodeNumber: Number(episode.episode_num),
    };

    // C329 a: the sound the provider's scan names; a panel can send `info`
    // as an empty list.
    const info: unknown = (copy?.episode ?? episode).info;
    const streams =
        info && typeof info === 'object' && !Array.isArray(info)
            ? (info as { audio?: unknown; video?: unknown })
            : undefined;
    const audioCodec = readStreamInfo(streams?.audio)?.codec_name;
    // 3R-DBZ-NAL-3-OCTETS: the picture's NAL length size the scan states.
    const videoNalLengthSize = readVideoNalLengthSize(streams?.video);
    const playback: ResolvedPortalPlayback = {
        streamUrl: request.streamUrl,
        title: episode.title,
        thumbnail: selectedItem.info.cover,
        startTime: request.startTime,
        contentInfo,
        ...(copy
            ? {
                  readFrom: {
                      ...contentInfo,
                      playlistId: copy.playlist.id,
                      contentXtreamId: Number(copy.episode.id),
                      seriesXtreamId: copy.seriesId,
                  },
              }
            : {}),
        userAgent: account.userAgent,
        referer: account.referrer,
        origin: account.origin,
        ...(audioCodec ? { audioCodec } : {}),
        ...(videoNalLengthSize ? { videoNalLengthSize } : {}),
        // Measured on the other file: a copy may be cut elsewhere.
        ...knownDurationOf(
            copy ? undefined : request.knownDurationSeconds,
            info
        ),
    };

    const episodeState = resolveSeriesPlaybackEpisodeState({
        episodesBySeason: selectedItem.episodes,
        currentEpisodeId: episode.id,
        fallbackSeasonNumber: Number(episode.season),
        fallbackEpisodeNumber: Number(episode.episode_num),
    });
    return { playback, episodeState };
}
