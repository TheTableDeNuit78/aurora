import { computed, inject, Injectable } from '@angular/core';
import { Store } from '@ngrx/store';
import { SettingsStore } from '@iptvnator/services';
import { stalkerPortalsShown } from '@iptvnator/shared/interfaces';
import { selectAllPlaylistsMeta } from './selectors';

/**
 * « Portails Stalker » (C546 D; Hugo, 14 Dec 2026 at 13:28: « juste le
 * désactiver […] dans un paramètre », 13:35: « Je valide pour Stalker »):
 * whether Stalker shows where an account is added — the add dialog's
 * method, the welcome's link. The setting on, or a Stalker account already
 * there (`stalkerPortalsShown`). One place for the rule, so each screen reads
 * the same answer.
 */
@Injectable({ providedIn: 'root' })
export class StalkerPortalsShownService {
    private readonly settings = inject(SettingsStore);
    private readonly playlists = inject(Store).selectSignal(
        selectAllPlaylistsMeta
    );

    readonly shown = computed(() =>
        stalkerPortalsShown(
            this.settings.showStalkerPortals?.(),
            this.playlists()
        )
    );
}
