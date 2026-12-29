import { computed, inject, Signal } from '@angular/core';
import { Store } from '@ngrx/store';
import {
    selectAllPlaylistsMeta,
    selectPlaylistsLoadingFlag,
} from '@iptvnator/m3u-state';
import { CollectionWriteKind } from '@iptvnator/portal/shared/util';

/**
 * What the sources hold, for the rows kept from the last visit: M3U and
 * Stalker sources carry their own favorites and history, a refresh renumbers
 * a catalog, a renamed source renames its rows. `null` until they are read.
 * Must run in an injection context.
 */
export function createCollectionSources(
    mode: Signal<CollectionWriteKind>
): Signal<string | null> {
    const store = inject(Store);
    const playlists = store.selectSignal(selectAllPlaylistsMeta);
    const playlistsLoaded = store.selectSignal(selectPlaylistsLoadingFlag);
    return computed(() =>
        playlistsLoaded()
            ? JSON.stringify(
                  playlists().map((playlist) => [
                      playlist._id,
                      playlist.title,
                      playlist.importDate,
                      playlist.updateDate,
                      playlist.xtreamContentTypes,
                      playlist.favorites,
                      mode() === 'recent' ? playlist.recentlyViewed : null,
                  ])
              )
            : null
    );
}
