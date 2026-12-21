import { Channel, PlaylistMeta } from '@iptvnator/shared/interfaces';

export type ExternalPlayerHeaderFallback = Pick<
    PlaylistMeta,
    'userAgent' | 'referrer' | 'origin'
>;

function firstNonEmpty(...values: (string | undefined)[]): string | undefined {
    for (const value of values) {
        const trimmed = value?.trim();
        if (trimmed) {
            return trimmed;
        }
    }
    return undefined;
}

/**
 * The request headers of a stream: the playlist-level custom
 * User-Agent/Referer/Origin configured on import, with the channel-level
 * `#EXTVLCOPT` values authoritative — the playlist values only fill the gaps
 * (#1221). The web player sends them through its playback payload
 * (ElectronStreamHeadersService); MPV and VLC, their first readers, are gone
 * (3R-LECTEURS-P18F-2-3).
 */
export function resolveExternalPlayerHttpHeaders(
    channel: Pick<Channel, 'http'> | undefined | null,
    playlist?: ExternalPlayerHeaderFallback | null
): {
    'user-agent': string | undefined;
    referer: string | undefined;
    origin: string | undefined;
} {
    return {
        'user-agent': firstNonEmpty(
            channel?.http?.['user-agent'],
            playlist?.userAgent
        ),
        referer: firstNonEmpty(channel?.http?.referrer, playlist?.referrer),
        origin: firstNonEmpty(channel?.http?.origin, playlist?.origin),
    };
}
