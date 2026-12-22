import { inject, Injector } from '@angular/core';
import {
    type XtreamCredentials,
    XtreamUrlService,
} from '@iptvnator/portal/xtream/data-access';
import {
    buildXtreamEpgMappingKey,
    playlistDisplayLabel,
} from '@iptvnator/shared/interfaces';
import type {
    EpgGuideChannel,
    EpgGuideRecordingTarget,
} from '@iptvnator/ui/epg';
import type { XtreamLiveChannelItem } from './xtream-live-channel-navigation.service';

/** The open account, as the store gives it. */
export type XtreamGuideRecordingPlaylist = XtreamCredentials & {
    id: string;
    name?: string | null;
    title?: string | null;
    userAgent?: string | null;
    referrer?: string | null;
    origin?: string | null;
};

/**
 * What the guide's « Programmer l'enregistrement » records for one row: the
 * channel's live stream in MPEG-TS — what ffmpeg copies as it comes, and the
 * old Aurora's (`liveUrl(streamId, 'ts')`, `main/recordings/manager.ts:183`) — with
 * the account's headers and the labels the Recordings tab shows. The same
 * snapshot as the player's own recordings (`recordingMetadata`,
 * `live-stream-layout.component.ts`). Null without an account or a stream.
 */
export function xtreamGuideRecordingTarget(
    urls: Pick<XtreamUrlService, 'constructLiveUrl'>,
    playlist: XtreamGuideRecordingPlaylist | null | undefined,
    item: XtreamLiveChannelItem | undefined,
    channelName: string
): EpgGuideRecordingTarget | null {
    if (!playlist || !item?.xtream_id) return null;
    const url = urls.constructLiveUrl(playlist, item.xtream_id, 'ts');
    if (!url) return null;
    return {
        url,
        userAgent: playlist.userAgent ?? null,
        referer: playlist.referrer ?? null,
        origin: playlist.origin ?? null,
        channelName,
        channelLogoUrl:
            item.poster_url?.trim() || item.stream_icon?.trim() || undefined,
        playlistId: playlist.id,
        playlistName:
            playlistDisplayLabel(playlist.name ?? playlist.title) || undefined,
        sourceType: 'xtream',
        epgChannelId: buildXtreamEpgMappingKey(playlist.id, item.xtream_id),
    };
}

/**
 * The guide source's `recordingTarget`, called in its injection context. The
 * URL service is taken on the first pick only: the guide opens without it.
 */
export function injectXtreamGuideRecording(
    itemOf: (channel: EpgGuideChannel) => XtreamLiveChannelItem | undefined,
    playlist: () => XtreamGuideRecordingPlaylist | null | undefined,
    nameOf: (item: XtreamLiveChannelItem) => string
): (channel: EpgGuideChannel) => EpgGuideRecordingTarget | null {
    const injector = inject(Injector);
    return (channel) => {
        const item = itemOf(channel);
        return item
            ? xtreamGuideRecordingTarget(
                  injector.get(XtreamUrlService),
                  playlist(),
                  item,
                  nameOf(item)
              )
            : null;
    };
}
