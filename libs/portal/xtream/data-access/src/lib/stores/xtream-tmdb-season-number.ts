import { openingSeasonKey } from '@iptvnator/portal/shared/util';
import {
    PlaybackPositionData,
    XtreamSerieDetails,
    resolveEnrichmentSeasonNumber,
} from '@iptvnator/shared/interfaces';

/**
 * TMDB's number of a provider's season, or null for one without a number.
 * Per-season provider slices ("The Mandalorian (2 season)") renumber their
 * single season to 1 — the title marker names the real TMDB season.
 */
export function tmdbSeasonNumber(
    selected: XtreamSerieDetails,
    name: string,
    seasonKey: string
): number | null {
    const providerSeasonNumber = Number(
        selected.episodes?.[seasonKey]?.[0]?.season ?? seasonKey
    );
    if (!Number.isFinite(providerSeasonNumber)) return null;
    return resolveEnrichmentSeasonNumber({
        rawTitle: name,
        providerSeasonNumber,
        providerSeasonCount: Object.keys(selected.episodes ?? {}).length,
    });
}

/** Where a show's stored positions are read: `withPlaybackPositions`. */
export interface OpeningSeasonStore {
    currentPlaylist?: () => { id: string } | null;
    /** Without it, the season of a show never played. */
    seriesRowsAhead?: (
        playlistId: string,
        seriesId: number
    ) => Promise<readonly PlaybackPositionData[]>;
}

/**
 * 5-FICHES-F4: the names and images of the season a show opens on (the one
 * its stored positions lead to, never the first by default:
 * 5-FICHES-SAISON-OUVERTE-AVANT-F4), asked as soon as the show's number is
 * known, beside its page and not after it. `enrichSerialSeasonWithTmdb` takes
 * them.
 */
export function openingSeasonAhead(
    store: OpeningSeasonStore,
    selected: XtreamSerieDetails & { series_id?: string | number },
    name: string,
    ask: (tmdbId: number, seasonNumber: number) => void
): { onShowMatched?: (tmdbId: number) => void } {
    if (Object.keys(selected.episodes ?? {}).length === 0) return {};
    const playlistId = store.currentPlaylist?.()?.id;
    const readPositions = async () =>
        (playlistId &&
            (await store.seriesRowsAhead?.(
                playlistId,
                Number(selected.series_id)
            ))) ||
        [];
    return {
        onShowMatched: (tmdbId) =>
            void readPositions().then((positions) => {
                const key = openingSeasonKey(selected.episodes, positions);
                const season =
                    key === undefined
                        ? null
                        : tmdbSeasonNumber(selected, name, key);
                if (season !== null) ask(tmdbId, season);
            }),
    };
}
