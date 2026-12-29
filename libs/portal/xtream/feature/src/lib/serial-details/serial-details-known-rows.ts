import { inject, untracked } from '@angular/core';
import {
    XtreamPositionsAhead,
    XtreamStore,
} from '@iptvnator/portal/xtream/data-access';
import type { PlaybackPositionData } from '@iptvnator/shared/interfaces';

export type KnownSeriesRows = (
    playlistId: string,
    seriesId: number
) => readonly PlaybackPositionData[] | undefined;

/**
 * What is known of a series' stored positions before its sheet reads them
 * (5-FICHE-SERIE-PROGRESSION-DES-LA-1RE-IMAGE-F4), as a film's (C145 d5, H26
 * 4-R9): the catalog's, else those its card's hover read — from the home
 * page, the catalog's are not read for its playlist —; undefined when
 * neither knows.
 */
export function injectKnownSeriesRows(): KnownSeriesRows {
    const store = inject(XtreamStore);
    const ahead = inject(XtreamPositionsAhead);
    return (playlistId, seriesId) =>
        untracked(
            () =>
                store.seriesRowsKnown(playlistId, seriesId) ??
                ahead.peekSeries(playlistId, seriesId)
        );
}
