import { providerVodMetadataOf } from '@iptvnator/portal/shared/data-access';
import {
    resolveXtreamVodPlaybackSource,
    type XtreamPlaylistData,
} from '@iptvnator/portal/xtream/data-access';
import type {
    PlaybackPositionData,
    PlayerContentInfo,
    ResolvedPortalPlayback,
    XtreamVodDetails,
} from '@iptvnator/shared/interfaces';
import { resolveXtreamVodPlaybackPresentation } from './vod-details-playback-presentation';

/** What the route copy's playback is built from. */
export interface VodPlaybackParts {
    readonly vodItem: XtreamVodDetails | null;
    readonly playlist: XtreamPlaylistData | null | undefined;
    readonly streamUrlOf: (vodItem: XtreamVodDetails) => string | null;
    /** The route's vod id; a provider that omits it falls back to the stream id. */
    readonly routeVodId: number | undefined;
    /** The ROUTE copy's row when resuming, else null. */
    readonly position: PlaybackPositionData | null;
}

/**
 * The playback the route copy resolves to, with the saved resume point when
 * `position` is given. Null when the item carries no playable source or no
 * playlist is current.
 */
export function buildXtreamVodPlayback(
    parts: VodPlaybackParts
): ResolvedPortalPlayback | null {
    const { vodItem, playlist, routeVodId, position } = parts;
    if (!vodItem) return null;
    const source = resolveXtreamVodPlaybackSource(vodItem);
    if (!source || !playlist) return null;
    const streamUrl = parts.streamUrlOf(vodItem);
    if (!streamUrl) return null;

    const presentation = resolveXtreamVodPlaybackPresentation(vodItem);
    // Master's sparse-details fallback: a provider that omits the route
    // id still has the stream id on the resolved source.
    const id =
        routeVodId != null && Number.isSafeInteger(routeVodId) && routeVodId > 0
            ? routeVodId
            : source.streamId;
    const contentInfo: PlayerContentInfo = {
        playlistId: playlist.id,
        contentXtreamId: id,
        contentType: 'vod',
    };
    // C329 a: the sound the provider's scan names.
    const audioCodec = providerVodMetadataOf(vodItem).audioCodec;
    return {
        streamUrl,
        title: presentation.title,
        thumbnail: presentation.posterUrl,
        ...(position ? { startTime: position.positionSeconds } : {}),
        contentInfo,
        userAgent: playlist.userAgent,
        referer: playlist.referrer,
        origin: playlist.origin,
        ...(audioCodec ? { audioCodec } : {}),
    };
}
