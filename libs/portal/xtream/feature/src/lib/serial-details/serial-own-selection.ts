import type { XtreamSerieDetails } from '@iptvnator/shared/interfaces';
import type { XtreamSerieDetailsView } from './serial-details-playback.service';

export type StoredSerieSelection = XtreamSerieDetails & {
    readonly series_id?: string | number;
};

/**
 * 3R-TEL-MINI-AUTRE-FICHE — the store's selection is one for the whole app:
 * another sheet opened while this one waits behind the phone's mini-player
 * empties it, then fills it with its own series. The page keeps the series
 * its route addresses meanwhile; otherwise it shows what the store holds,
 * as before. `selection` is the store's `selectedItem()`, a series here.
 */
export function ownSeriesSelection(
    selection: unknown,
    kept: XtreamSerieDetailsView | null,
    serialId: unknown
): XtreamSerieDetailsView | null {
    const stored = selection as StoredSerieSelection | null;
    const next = stored
        ? { ...stored, series_id: Number(stored.series_id) }
        : null;
    const own = Number(serialId);
    if (next && next.series_id === own) {
        return next;
    }
    return kept && Number.isFinite(own) && kept.series_id === own ? kept : next;
}
