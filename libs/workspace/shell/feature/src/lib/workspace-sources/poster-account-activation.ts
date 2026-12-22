import { effect, Injector, untracked } from '@angular/core';
import { PlaylistRefreshActionService } from '@iptvnator/playlist/shared/ui';
import { PlaylistContextFacade } from '@iptvnator/playlist/shared/util';
import { SourceActivityService } from '@iptvnator/services';
import { PlaylistMeta } from '@iptvnator/shared/interfaces';
import { isAccount } from './account-poster';

/**
 * R3-compte (C206 a): with the switcher gone, a lone account had no way left
 * to become active again — after the active one was deleted (the store clears
 * it), or once an M3U playlist was opened. The poster's account is then the
 * bar's, so Films, Séries and Direct are the poster's. An active account stays
 * until a card changes it; one a refresh, an import or a delete holds waits,
 * as a card does. Not before the library is in: `PlaylistContextFacade`
 * brings the stored one back then, and this must not race it.
 */
export function keepPosterAccountActive(
    openAccount: () => PlaylistMeta | null,
    allPlaylists: () => readonly PlaylistMeta[],
    injector: Injector
): void {
    effect(
        () => {
            const open = openAccount();
            if (!open) return;
            const facade = injector.get(PlaylistContextFacade);
            if (!facade.allPlaylistsLoaded()) return;
            const activeId = facade.activePlaylistId();
            if (activeId === open._id) return;
            const active = activeId
                ? allPlaylists().find((p) => p._id === activeId)
                : undefined;
            if (active && isAccount(active)) return;
            const id = open._id;
            if (
                injector.get(SourceActivityService).isBusy(id) ||
                injector.get(PlaylistRefreshActionService).isSourceBusy(id)
            ) {
                return;
            }
            untracked(() => facade.activatePlaylist(id));
        },
        { injector }
    );
}
