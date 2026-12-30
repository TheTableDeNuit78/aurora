import {
    providerVodMetadataOf,
    readVideoNalLengthSize,
} from '@iptvnator/portal/shared/data-access';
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
import { knownDurationOf } from '../xtream-known-duration';

/** What the route copy's playback is built from. */
export interface VodPlaybackParts {
    readonly vodItem: XtreamVodDetails | null;
    readonly playlist: XtreamPlaylistData | null | undefined;
    readonly streamUrlOf: (vodItem: XtreamVodDetails) => string | null;
    /** The route's vod id; a provider that omits it falls back to the stream id. */
    readonly routeVodId: number | undefined;
    /** The ROUTE copy's row when resuming, else null. */
    readonly position: PlaybackPositionData | null;
    /**
     * The ROUTE copy's saved length, even without resuming (Play, Restart):
     * the relay's last resort (3R-REPRISE-BANDEAU-ABSENT).
     */
    readonly savedLengthSeconds?: number;
    /**
     * 5-FILM-SON-RETENU-APRES-FERMETURE: the sound the ROUTE copy's row kept,
     * resuming or not: the provider names none.
     */
    readonly savedAudioCodec?: string | null;
}

/**
 * The playback the route copy resolves to, with the saved resume point when
 * `position` is given, and the length measured at a viewing before (the
 * resume row's, else `savedLengthSeconds`), else the provider's.
 * Null when the item carries no playable source or no playlist is current.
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
    // C329 a: the sound the provider's scan names — first: a film with
    // several sounds starts as it did. Else the one read at a viewing before.
    const audioCodec =
        providerVodMetadataOf(vodItem).audioCodec || parts.savedAudioCodec;
    // 3R-DBZ-NAL-3-OCTETS: the picture's NAL length size the scan states.
    const info: unknown = vodItem.info;
    const videoNalLengthSize =
        info && typeof info === 'object' && !Array.isArray(info)
            ? readVideoNalLengthSize((info as { video?: unknown }).video)
            : undefined;
    // 3R-REPRISE-BANDEAU-ABSENT: the length measured at a viewing before
    // (the resume row's, else the route row's: Play, Restart).
    const knownDurationSeconds =
        position?.durationSeconds ?? parts.savedLengthSeconds;
    return {
        streamUrl,
        title: presentation.title,
        thumbnail: presentation.posterUrl,
        ...(position ? { startTime: position.positionSeconds } : {}),
        ...knownDurationOf(knownDurationSeconds, info),
        contentInfo,
        userAgent: playlist.userAgent,
        referer: playlist.referrer,
        origin: playlist.origin,
        ...(audioCodec ? { audioCodec } : {}),
        ...(videoNalLengthSize ? { videoNalLengthSize } : {}),
    };
}
