import { inject } from '@angular/core';
import { Store } from '@ngrx/store';
import { TranslateService } from '@ngx-translate/core';
import {
    PlaylistActions,
    selectAllPlaylistsMeta,
    selectPlaylistsLoadingFlag,
} from '@iptvnator/m3u-state';
import { LazySnackBar, XtreamDailyRefreshService } from '@iptvnator/services';
import type { PlaylistMetaUpdate } from '@iptvnator/shared/interfaces';
import { filter, firstValueFrom } from 'rxjs';

/** Long enough to be read: nothing to click, nothing changed. */
const SHRUNK_TOAST_MS = 10_000;

/**
 * R5 (C207 b): every Xtream account due — not updated for a day — in turn,
 * one at a time. An account read in full waits a day; one whose list could
 * not be read is tried again at the next launch. A list much shorter than
 * its catalog changes nothing, and says so.
 */
export async function runXtreamDailyUpdate(): Promise<void> {
    const store = inject(Store);
    const refresh = inject(XtreamDailyRefreshService);
    const snackBar = inject(LazySnackBar);
    const translate = inject(TranslateService);

    await firstValueFrom(
        store.select(selectPlaylistsLoadingFlag).pipe(filter(Boolean))
    );
    const playlists = await firstValueFrom(
        store.select(selectAllPlaylistsMeta)
    );
    const now = Date.now();
    for (const playlist of playlists) {
        if (!refresh.isDue(playlist, now)) continue;
        try {
            const result = await refresh.updateAccount(playlist);
            if (result.status !== 'done') continue;
            if (result.updateDate !== undefined) {
                // Already written by the service: the store only follows.
                store.dispatch(
                    PlaylistActions.updatePlaylistMeta({
                        playlist: {
                            _id: playlist._id,
                            updateDate: result.updateDate,
                        } as PlaylistMetaUpdate,
                        persist: false,
                    })
                );
            }
            if (result.shrunk.length > 0) {
                void snackBar.open(
                    translate.instant(
                        'HOME.PLAYLISTS.REFRESH_XTREAM_DIALOG.SHRUNK',
                        { name: playlist.title }
                    ),
                    undefined,
                    { duration: SHRUNK_TOAST_MS }
                );
            }
        } catch (error) {
            // Never the message: it can carry the account's address.
            console.warn(
                '[Xtream daily update] Account not updated:',
                error instanceof Error ? error.name : 'error'
            );
        }
    }
}
