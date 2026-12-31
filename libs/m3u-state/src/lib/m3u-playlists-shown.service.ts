import { computed, inject, Injectable } from '@angular/core';
import { Store } from '@ngrx/store';
import { SettingsStore } from '@iptvnator/services';
import { m3uPlaylistsShown } from '@iptvnator/shared/interfaces';
import { selectAllPlaylistsMeta } from './selectors';

/**
 * « Playlists M3U » (Hugo, 30 Dec 2026, #3309: « cache les trucs M3U et le
 * reactiver dans les reglages et tout s'affiche »): whether anything of M3U
 * shows — its page under « ⋯ », its kind where an account is added, its row in
 * Metadata. The setting on, or a playlist already there
 * (`m3uPlaylistsShown`). One place for the rule, as
 * `StalkerPortalsShownService`.
 */
@Injectable({ providedIn: 'root' })
export class M3uPlaylistsShownService {
    private readonly settings = inject(SettingsStore);
    private readonly playlists = inject(Store).selectSignal(
        selectAllPlaylistsMeta
    );

    readonly shown = computed(() =>
        m3uPlaylistsShown(this.settings.showM3uPlaylists?.(), this.playlists())
    );
}
