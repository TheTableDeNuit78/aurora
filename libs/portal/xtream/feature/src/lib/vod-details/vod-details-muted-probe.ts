import { effect, inject, untracked } from '@angular/core';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access';
import { StreamProbeService } from '@iptvnator/services';
import { XtreamMutedTitlesService } from '../xtream-muted-titles';
import type { VodDetailsSelectionService } from './vod-details-selection.service';

/**
 * C72 A: the film page asks its provider for 4 KB once the film is known to
 * be playable, as the old film page probed on opening — once per film shown,
 * not on each later enrichment of the same film. Desktop only: the web build
 * cannot reach a provider (see StreamProbeService).
 */
export function probeOpenedFilmForMutedList(
    selection: Pick<
        VodDetailsSelectionService,
        'playableVodItem' | 'selectedVodId'
    >
): void {
    if (!inject(StreamProbeService).isAvailable) return;
    const store = inject(XtreamStore);
    const muted = inject(XtreamMutedTitlesService);
    let asked = '';
    effect(() => {
        const item = selection.playableVodItem();
        const filmId = selection.selectedVodId();
        const playlist = store.currentPlaylist();
        if (!item || !playlist || !Number.isSafeInteger(filmId) || filmId <= 0)
            return;
        const key = `${playlist.id}:${filmId}`;
        if (key === asked) return;
        asked = key;
        untracked(() => {
            void muted.probeOpenedFilm(
                playlist.id,
                filmId,
                store.constructVodStreamUrl(item),
                {
                    userAgent: playlist.userAgent,
                    referer: playlist.referrer,
                    origin: playlist.origin,
                },
                // 3R-FICHE-SERIE-PREND-LA-PLACE, 3R-SON-1ER-LANCEMENT-NOIR:
                // only when a place stays free for the player.
                { onlyWithRoom: playlist }
            );
        });
    });
}
