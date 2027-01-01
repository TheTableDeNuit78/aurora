import type { ReplayTry } from '@iptvnator/portal/shared/util';
import {
    XtreamPlaylistData,
    XtreamUrlService,
} from '@iptvnator/portal/xtream/data-access';
import { downloadsOnPhone } from '@iptvnator/services';
import {
    EpgProgram,
    epgProviderClockMs,
    XTREAM_CLIENT_USER_AGENT,
} from '@iptvnator/shared/interfaces';
import {
    EpgArchiveCopyService,
    EpgArchiveDownloadService,
    EpgProgramActivationEvent,
    type EpgGuideCatchUp,
    type EpgGuideChannel,
    isWithinArchiveWindow,
} from '@iptvnator/ui/epg';
import { XtreamLiveChannelItem } from './xtream-live-channel-navigation.service';

export function xtreamArchiveDays(item: XtreamLiveChannelItem | null): number {
    return Math.max(0, Number(item?.tv_archive_duration ?? 0) || 0);
}

export function supportsXtreamArchive(
    item: XtreamLiveChannelItem | null
): boolean {
    return Number(item?.tv_archive ?? 0) === 1 && xtreamArchiveDays(item) > 0;
}

/**
 * Idea 17 (CHOISIES.md:80-83): whether the channel's archive replays
 * `program` from its start while it is on air — started, not ended, its start
 * inside the archive window. `nowMs` is on the provider's clock
 * (`epgProviderClockMs`), as the programme's times are.
 */
export function canStartOverXtreamProgramme(
    item: XtreamLiveChannelItem | null,
    program: EpgProgram | null,
    nowMs: number
): boolean {
    if (!item || !program || !supportsXtreamArchive(item)) return false;
    const start = getProgramTimestampSeconds(
        program.start,
        program.startTimestamp
    );
    const stop = getProgramTimestampSeconds(
        program.stop,
        program.stopTimestamp
    );
    return (
        !!start &&
        !!stop &&
        start * 1000 <= nowMs &&
        nowMs < stop * 1000 &&
        isWithinArchiveWindow(start * 1000, xtreamArchiveDays(item), nowMs)
    );
}

/** The button goes down on what replays `program`, of the channel `item`. */
export type XtreamReplayAhead = (
    event: PointerEvent,
    program: EpgProgram,
    item: XtreamLiveChannelItem
) => void;

/**
 * What replays `program`: its click plays it, its press asks for its address
 * before (`askListAhead`). Null for a programme without its times.
 */
export function xtreamReplayStart(
    urls: XtreamUrlService,
    playlist: XtreamPlaylistData,
    program: EpgProgram,
    item: XtreamLiveChannelItem
): Promise<ReplayTry> | null {
    const start = getProgramTimestampSeconds(
        program.start,
        program.startTimestamp
    );
    const stop = getProgramTimestampSeconds(
        program.stop,
        program.stopTimestamp
    );
    if (!start || !stop) return null;
    return urls.startCatchup(
        playlist.id,
        {
            allowedOutputFormats: playlist.allowedOutputFormats,
            serverUrl: playlist.serverUrl,
            username: playlist.username,
            password: playlist.password,
            userAgent: playlist.userAgent?.trim() || undefined,
        },
        item.xtream_id,
        start,
        stop,
        playlist.serverTimezone
    );
}

/** The guide's catch-up, with the start-over of a programme on air (idea 17). */
export interface XtreamGuideCatchUp extends EpgGuideCatchUp {
    canStartOver(channel: EpgGuideChannel, program: EpgProgram): boolean;
    startOver(
        channel: EpgGuideChannel,
        program: EpgProgram,
        displayed: readonly EpgGuideChannel[]
    ): void;
}

export function createXtreamGuideCatchUp(
    offsetMinutes: () => number,
    resolve: (channel: EpgGuideChannel) => XtreamLiveChannelItem | undefined,
    play: (
        program: EpgProgram,
        item: XtreamLiveChannelItem,
        displayed: readonly EpgGuideChannel[]
    ) => void,
    ahead?: XtreamReplayAhead
): XtreamGuideCatchUp {
    const available = (channel: EpgGuideChannel, program: EpgProgram) => {
        const item = resolve(channel);
        if (!item || !supportsXtreamArchive(item)) return undefined;
        const start = getProgramTimestampSeconds(
            program.start,
            program.startTimestamp
        );
        const stop = getProgramTimestampSeconds(
            program.stop,
            program.stopTimestamp
        );
        const now = epgProviderClockMs(Date.now(), offsetMinutes());
        return start &&
            stop &&
            stop > start &&
            stop * 1000 <= now &&
            isWithinArchiveWindow(start * 1000, xtreamArchiveDays(item), now)
            ? item
            : undefined;
    };
    const airing = (channel: EpgGuideChannel, program: EpgProgram) => {
        const item = resolve(channel) ?? null;
        const now = epgProviderClockMs(Date.now(), offsetMinutes());
        return canStartOverXtreamProgramme(item, program, now)
            ? item
            : undefined;
    };
    return {
        canWatch: (channel, program) => !!available(channel, program),
        watch: (channel, program, displayed) => {
            const item = available(channel, program);
            if (item) play(program, item, displayed);
        },
        canStartOver: (channel, program) => !!airing(channel, program),
        startOver: (channel, program, displayed) => {
            const item = airing(channel, program);
            if (item) play(program, item, displayed);
        },
        ahead: (event, channel, program) => {
            const item =
                available(channel, program) ?? airing(channel, program);
            if (item) ahead?.(event, program, item);
        },
    };
}

/** Archive actions capture their source without changing the playback session. */
export async function activateXtreamArchiveAction(
    event: EpgProgramActivationEvent,
    playlist: XtreamPlaylistData | null | undefined,
    item: XtreamLiveChannelItem,
    downloadsAvailable: boolean,
    services: {
        copy: EpgArchiveCopyService;
        downloads: EpgArchiveDownloadService;
        urls: XtreamUrlService;
    }
): Promise<void> {
    const start = getProgramTimestampSeconds(
        event.program.start,
        event.program.startTimestamp
    );
    const stop = getProgramTimestampSeconds(
        event.program.stop,
        event.program.stopTimestamp
    );
    const resolve = () =>
        playlist && start && stop && stop > start
            ? services.urls.resolveCatchupUrl(
                  playlist.id,
                  playlist,
                  item.xtream_id,
                  start,
                  stop,
                  playlist.serverTimezone
              )
            : null;
    if (event.type === 'copy-catchup-url') {
        await services.copy.copy(resolve);
        return;
    }
    if (
        event.type !== 'download-catchup' ||
        !downloadsAvailable ||
        !playlist ||
        !start ||
        !stop ||
        stop > Date.now() / 1000 ||
        stop <= start
    )
        return;
    const days = Number(item.tv_archive_duration ?? 0);
    const programme = [
        playlist.id,
        playlist,
        item.xtream_id,
        start,
        stop,
        playlist.serverTimezone,
    ] as const;
    await services.downloads.start(
        {
            playlistId: playlist.id,
            xtreamId: item.xtream_id,
            playlistType: 'xtream',
            serverUrl: playlist.serverUrl,
            title: event.program.title,
            posterUrl: item.poster_url ?? item.stream_icon ?? undefined,
            catchup: {
                channelName: item.title ?? item.name ?? '',
                startTimestamp: start,
                stopTimestamp: stop,
                ...(days > 0
                    ? { expiresAt: Math.floor(start + days * 86400) }
                    : {}),
            },
            headers: {
                userAgent:
                    playlist.userAgent?.trim() || XTREAM_CLIENT_USER_AGENT,
                referer: playlist.referrer,
                origin: playlist.origin,
            },
        },
        () =>
            downloadsOnPhone()
                ? services.urls.catchupDownloadUrls(...programme)
                : services.urls.resolveCatchupUrl(...programme)
    );
}

export function getProgramTimestampSeconds(
    dateValue: string,
    unixTimestampValue?: number | string | null
): number | null {
    const unixTimestamp = Number.parseInt(String(unixTimestampValue ?? ''), 10);
    if (Number.isFinite(unixTimestamp) && unixTimestamp > 0) {
        return unixTimestamp;
    }

    const parsedDate = Date.parse(dateValue);
    return Number.isFinite(parsedDate) ? Math.floor(parsedDate / 1000) : null;
}
