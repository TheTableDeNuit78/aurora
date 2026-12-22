import {
    resolveChannelEpgLookupKey,
    resolveExternalPlayerHttpHeaders,
} from '@iptvnator/m3u-state';
import {
    type Channel,
    type PlaylistMeta,
    playlistDisplayLabel,
} from '@iptvnator/shared/interfaces';
import type { EpgGuideRecordingTarget } from '@iptvnator/ui/epg';

/**
 * What the guide's « Programmer l'enregistrement » records for one M3U row:
 * the channel's stream with its own `#EXTVLCOPT` headers, the playlist's as a
 * fallback — the player's rule (`resolveExternalPlayerHttpHeaders`) — and
 * the labels its own recordings carry (`recordingMetadata`,
 * `video-player.component.ts`). Null for a stream the recorder cannot open
 * (it takes http(s) only), so the row offers nothing.
 */
export function m3uGuideRecordingTarget(
    channel: Channel | undefined,
    playlist: PlaylistMeta | null | undefined,
    channelName: string
): EpgGuideRecordingTarget | null {
    const url = channel?.url?.trim();
    if (!channel || !url || !/^https?:\/\//i.test(url)) return null;
    const headers = resolveExternalPlayerHttpHeaders(channel, playlist);
    return {
        url,
        userAgent: headers['user-agent'] ?? null,
        referer: headers.referer ?? null,
        origin: headers.origin ?? null,
        channelName,
        channelLogoUrl: channel.tvg?.logo?.trim() || undefined,
        playlistId: playlist?._id || undefined,
        playlistName: playlistDisplayLabel(playlist?.title) || undefined,
        sourceType: 'm3u',
        epgChannelId: resolveChannelEpgLookupKey(channel) || undefined,
    };
}
