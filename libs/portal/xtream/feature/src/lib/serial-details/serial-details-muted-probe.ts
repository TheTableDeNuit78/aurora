import { effect, inject, untracked, type Signal } from '@angular/core';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access';
import { StreamProbeService } from '@iptvnator/services';
import { XtreamMutedTitlesService } from '../xtream-muted-titles';
import type { XtreamSerieDetailsView } from './serial-details-playback.service';

/**
 * C103 A on Series (Hugo, 21 Nov 2026 at 21:21: « faudrait masque ceux qui
 * ne repond pas pour film serie et direct »): the series page asks its
 * provider for the first episode of the season it shows, as the old series
 * page did (SeriesDetailPage.tsx:175-228) — once the list has picked that
 * season, and once per series shown, not again on a season switch or an
 * enrichment. The verdict is kept under the series' own id, the one its card
 * in the grid is faded and hidden by (the route's id is the card's
 * `xtream_id`); the old page kept it under the episode's id (kind
 * "episode") while its Series grid read "series". Desktop only: the web
 * build cannot reach a provider (see StreamProbeService).
 */
export function probeOpenedSeriesForMutedList(source: {
    readonly selectedItem: Signal<XtreamSerieDetailsView | null>;
    /** The season key the episode list shows, once it picked one. */
    readonly shownSeason: Signal<string | null | undefined>;
}): void {
    if (!inject(StreamProbeService).isAvailable) return;
    const store = inject(XtreamStore);
    const muted = inject(XtreamMutedTitlesService);
    let asked = '';
    effect(() => {
        const item = source.selectedItem();
        const playlist = store.currentPlaylist();
        const seriesId = Number(item?.series_id);
        if (
            !item ||
            !playlist ||
            !Number.isSafeInteger(seriesId) ||
            seriesId <= 0
        )
            return;
        const key = `${playlist.id}:${seriesId}`;
        if (key === asked) return;
        const season = source.shownSeason();
        const episode = season ? item.episodes?.[season]?.[0] : undefined;
        if (!episode) return;
        asked = key;
        untracked(() => {
            void muted.probeTitle(
                'series',
                playlist.id,
                seriesId,
                store.constructEpisodeStreamUrl(episode),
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
