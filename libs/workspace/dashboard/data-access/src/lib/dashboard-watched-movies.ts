import { isPortalPlaybackWatched } from '@iptvnator/portal/shared/util';
import type { DashboardPlaybackPositionMaps } from './dashboard-playback-positions';
import { xtreamFavoriteKey } from './dashboard-xtream-favorite';

/**
 * 4-8 (Hugo's choice C121 3): the films a saved position marks watched, one
 * key each in the stars' shape (`xtreamFavoriteKey`: account, kind, id), so
 * a home poster reads its « VU » from the key its star already carries. An
 * episode never makes its series « VU », as Séries never does.
 */
export function dashboardWatchedMovieKeys(
    loads: readonly DashboardPlaybackPositionMaps[]
): ReadonlySet<string> {
    const keys = new Set<string>();
    for (const maps of loads) {
        for (const [mapKey, position] of maps.byContent) {
            if (
                position.contentType !== 'vod' ||
                !isPortalPlaybackWatched(position)
            ) {
                continue;
            }
            const playlistId = playlistOfMapKey(mapKey);
            if (playlistId) {
                keys.add(
                    xtreamFavoriteKey({
                        playlist_id: playlistId,
                        type: 'movie',
                        xtream_id: position.contentXtreamId,
                    })
                );
            }
        }
    }
    return keys;
}

/**
 * The account of a `playbackPositionMapKey` (`playlist::id::kind`), read
 * from the right: the two last parts are the id and the kind.
 */
function playlistOfMapKey(mapKey: string): string | null {
    const kindAt = mapKey.lastIndexOf('::');
    const idAt = kindAt > 0 ? mapKey.lastIndexOf('::', kindAt - 1) : -1;
    return idAt > 0 ? mapKey.slice(0, idAt) : null;
}

/**
 * The accounts of the shown film posters whose positions the first load
 * (the history's, which « Reprendre » waits for) did not read: clearing the
 * history keeps the positions (`clearRecentlyViewed` deletes history rows
 * only), so a film Films still shows « VU » would lose it here without this
 * second read.
 */
export function dashboardUnreadPositionPlaylists(
    shownPlaylistIds: Iterable<string>,
    alreadyRead: ReadonlySet<string>
): string[] {
    const unread = new Set<string>();
    for (const playlistId of shownPlaylistIds) {
        if (playlistId && !alreadyRead.has(playlistId)) unread.add(playlistId);
    }
    return [...unread];
}
