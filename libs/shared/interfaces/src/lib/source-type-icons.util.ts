import type { PlaylistMeta } from './playlist-meta.type';

/**
 * One Material icon name per source type: the add dialog, provider
 * auto-detection, the backup and the reset summaries. A provider must look
 * the same on every screen, and no icon may stand for two providers.
 *
 * `m3u` is the provider family (summaries that count every M3U source); the
 * other M3U keys name how a playlist is added.
 */
export const SOURCE_TYPE_ICONS = {
    m3u: 'playlist_play',
    'm3u-url': 'link',
    'm3u-local': 'description',
    'm3u-text': 'subject',
    xtream: 'cloud',
    stalker: 'cast',
} as const;

/** The provider family a stored playlist belongs to. */
export type PlaylistSourceKind = 'm3u' | 'xtream' | 'stalker';

/**
 * The provider family, by the same precedence everywhere: a playlist counted
 * as Xtream is also listed as Xtream.
 */
export function resolvePlaylistSourceKind(
    playlist: Pick<PlaylistMeta, 'macAddress' | 'serverUrl'>
): PlaylistSourceKind {
    if (playlist.macAddress) {
        return 'stalker';
    }
    return playlist.serverUrl ? 'xtream' : 'm3u';
}
