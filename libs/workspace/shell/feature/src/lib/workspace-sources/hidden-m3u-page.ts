import { effect, inject, untracked } from '@angular/core';
import { Store } from '@ngrx/store';
import {
    M3uPlaylistsShownService,
    selectPlaylistsLoadingFlag,
} from '@iptvnator/m3u-state';
import { SourcesViewStateService } from '@iptvnator/playlist/shared/util';

/**
 * « Playlists M3U » kept from before, M3U hidden since (#3309): the page opens
 * on « Comptes », never on an empty screen no tab leads to. Once the library
 * is read: a playlist may still be on its way.
 */
export function leaveHiddenM3uPage(): void {
    const viewState = inject(SourcesViewStateService);
    const m3uShown = inject(M3uPlaylistsShownService).shown;
    const read = inject(Store).selectSignal(selectPlaylistsLoadingFlag);
    effect(() => {
        if (viewState.type() !== 'm3u' || !read() || m3uShown()) return;
        untracked(() => viewState.setType('all'));
    });
}
