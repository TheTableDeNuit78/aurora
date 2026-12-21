import {
    PlaylistUpdateState,
    type Playlist,
} from '@iptvnator/shared/interfaces';
import { applySourceDefinition } from '@iptvnator/shared/interfaces/source-definition';
import {
    resolvePlaylistEpgSourceState,
    playlistRefreshMatchesSource,
    retainPlaylistRefreshSource,
} from '@iptvnator/shared/m3u-utils';
import { inheritSourceRowSnapshot } from './source-sync/source-row-snapshot-context';

/**
 * Refresh owns parsed content; the current row owns connection, its own
 * dates and device activity.
 */
export function mergeRefreshedPlaylist(
    currentPlaylist: Playlist | undefined,
    updatedPlaylist: Playlist,
    playlistId: string
): Playlist {
    if (
        currentPlaylist &&
        !playlistRefreshMatchesSource(currentPlaylist, updatedPlaylist)
    )
        return currentPlaylist;
    const autoImportEpg = currentPlaylist
        ? currentPlaylist.autoImportEpg
        : updatedPlaylist.autoImportEpg;
    const epgSourceState = resolvePlaylistEpgSourceState({
        autoImportEpg,
        detectedEpgUrls:
            updatedPlaylist.detectedEpgUrls ?? currentPlaylist?.detectedEpgUrls,
        enabledEpgUrls: updatedPlaylist.epgUrls ?? currentPlaylist?.epgUrls,
        manualEpgUrls:
            updatedPlaylist.manualEpgUrls ?? currentPlaylist?.manualEpgUrls,
        disabledEpgUrls:
            updatedPlaylist.disabledEpgUrls ?? currentPlaylist?.disabledEpgUrls,
    });

    const merged = {
        ...currentPlaylist,
        ...updatedPlaylist,
        ...retainPlaylistRefreshSource(currentPlaylist),
        ...withKeptChannelIds(currentPlaylist, updatedPlaylist),
        _id: playlistId,
        count:
            updatedPlaylist.playlist?.items?.length ??
            currentPlaylist?.count ??
            updatedPlaylist.count,
        updateDate: Date.now(),
        updateState: PlaylistUpdateState.UPDATED,
        ...(currentPlaylist
            ? {
                  favorites: currentPlaylist.favorites,
                  recentlyViewed: currentPlaylist.recentlyViewed,
                  position: currentPlaylist.position,
                  ...keptListDates(currentPlaylist, updatedPlaylist),
              }
            : {}),
        ...(autoImportEpg !== undefined ? { autoImportEpg } : {}),
        epgUrls: epgSourceState.epgUrls,
        detectedEpgUrls: epgSourceState.detectedEpgUrls,
        manualEpgUrls: epgSourceState.manualEpgUrls,
        disabledEpgUrls: epgSourceState.disabledEpgUrls,
        autoRefresh:
            currentPlaylist?.autoRefresh ?? updatedPlaylist.autoRefresh,
    };
    const accepted = currentPlaylist?.sourceSyncBase
        ? applySourceDefinition(currentPlaylist.sourceSyncBase, {
              ...merged,
              sourceSyncBase: currentPlaylist.sourceSyncBase,
              sourceSyncRevision: currentPlaylist.sourceSyncRevision,
          })
        : merged;
    return inheritSourceRowSnapshot(currentPlaylist, accepted);
}

/**
 * A refresh is neither an import nor a use, and never renames the file
 * (3R-FIREBASE-M3U-RAFRAICHI-RENVOIE-LISTE-F1): the download sets all three
 * to now, or to the title, and an unchanged list then went to the backup.
 */
function keptListDates(
    current: Playlist,
    updated: Playlist
): Pick<Playlist, 'importDate' | 'lastUsage' | 'filename'> {
    return {
        importDate: current.importDate ?? updated.importDate,
        lastUsage: current.lastUsage ?? updated.lastUsage,
        filename: current.filename ?? updated.filename,
    };
}

type Channel = { id?: unknown; url?: unknown };

/**
 * The downloaded channels with the ids of the stored ones
 * (3R-FIREBASE-M3U-RAFRAICHI-RENVOIE-LISTE-F1): a download gives every
 * channel a new random id, so an unchanged list rewrote the whole account,
 * and a channel watched kept the id of a channel thrown away. A channel is
 * the same one when it has the same address; the same address twice pairs in
 * order. Linear: one map of the stored list.
 */
function withKeptChannelIds(
    current: Playlist | undefined,
    updated: Playlist
): Pick<Playlist, 'playlist'> | Record<string, never> {
    const fresh: unknown = updated.playlist?.items;
    const stored: unknown = current?.playlist?.items;
    if (!Array.isArray(fresh) || !Array.isArray(stored) || stored.length === 0)
        return {};
    const idsByUrl = new Map<string, string[]>();
    for (const item of stored as Channel[]) {
        if (typeof item?.url !== 'string' || typeof item.id !== 'string')
            continue;
        const ids = idsByUrl.get(item.url);
        if (ids) ids.push(item.id);
        else idsByUrl.set(item.url, [item.id]);
    }
    const taken = new Map<string, number>();
    const items = (fresh as Channel[]).map((item) => {
        if (typeof item?.url !== 'string') return item;
        const ids = idsByUrl.get(item.url);
        const n = taken.get(item.url) ?? 0;
        if (!ids || n >= ids.length) return item;
        taken.set(item.url, n + 1);
        return item.id === ids[n] ? item : { ...item, id: ids[n] };
    });
    return { playlist: { ...updated.playlist, items } };
}
