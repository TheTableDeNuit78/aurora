import { DestroyRef, inject } from '@angular/core';
import { Action, ActionsSubject } from '@ngrx/store';
import { PlaylistActions } from '@iptvnator/m3u-state';

type RemovalCommitted = ReturnType<
    typeof PlaylistActions.playlistRemovalCommitted
>;

function isRemovalCommitted(action: Action): action is RemovalCommitted {
    return action.type === PlaylistActions.playlistRemovalCommitted.type;
}

/**
 * 3B-REPRISE-APRES-SUPPR (Hugo, 3 Dec 2026 at 19:25: « quand j'importe ma
 * save il remet mon compte mais je n'ai pas les vitrines »). The root store
 * outlives the account it holds: once that account is deleted, it still
 * holds its catalog, its « imported » flag and its id. A backup brings the
 * account back under the same id, and the route then sees nothing to start
 * again — the account opened on « Something went wrong », its catalog never
 * imported. Whatever deleted it (Comptes, the home page, the error page), the
 * store lets it go the moment the removal is committed. Without the NgRx
 * store (a spec of the store alone), there is nothing to listen to.
 */
export function releaseWhenRemoved(store: {
    playlistId(): string | null;
    resetStore(): void;
}): void {
    const actions = inject(ActionsSubject, { optional: true });
    if (!actions) return;
    const subscription = actions.subscribe((action) => {
        if (
            isRemovalCommitted(action) &&
            store.playlistId() === action.playlistId
        )
            store.resetStore();
    });
    inject(DestroyRef).onDestroy(() => subscription.unsubscribe());
}
