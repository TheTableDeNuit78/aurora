import {
    TmdbEnrichmentService,
    extractYear,
    loadTmdbMergers,
    mergeEpisodesWithTmdb,
    tmdbSeasonPosterUrl,
} from '@iptvnator/services';
import {
    XtreamSerieDetails,
    XtreamVodInfo,
} from '@iptvnator/shared/interfaces';
import { preserveXtreamProviderIdentity } from '../xtream-content-metadata.util';
import {
    keepTmdbMerge,
    keepTmdbSeason,
    showsKeptTmdbMerge,
    vodInfoForEnrichment,
    type XtreamTmdbMergeMemory,
} from './xtream-tmdb-kept-merges';
import { keptTmdbSeason } from './xtream-tmdb-kept-seasons';
import { xtreamMatchIdentity } from './xtream-tmdb-match-identity';
import {
    type OpeningSeasonStore,
    openingSeasonAhead,
    tmdbSeasonNumber,
} from './xtream-tmdb-season-number';

/** For the hover, which loads this code already (`XtreamSheetPrefetch`). */
export { openingSeasonKey } from '@iptvnator/portal/shared/util';

/**
 * Async TMDB enrichment of the currently selected Xtream detail item.
 *
 * The detail view renders provider data immediately; these helpers run
 * afterwards and patch the selection with a field-level merge once TMDB
 * responds. A staleness guard drops the result if the user has navigated
 * to a different item in the meantime. All failures are swallowed by the
 * enrichment service — provider data is never degraded.
 */

interface EnrichableSelectionStore<TItem> extends OpeningSeasonStore {
    selectedItem: () => TItem | null;
    setSelectedItem: (item: TItem | null) => void;
    resetTmdbSeasonMetadata?: (seriesId: string | number) => void;
}

type SelectionRecord = { readonly [key: string]: unknown };

/** SONDE, jetable. */
const say = (what: string): void => {
    const page = globalThis as unknown as { auroraSonde?: string[] };
    page.auroraSonde = [
        ...(page.auroraSonde ?? []),
        `${Date.now()} app : ${what}`,
    ];
};
let sondePasses = 0;

export async function enrichVodSelectionWithTmdb<TItem extends SelectionRecord>(
    store: EnrichableSelectionStore<TItem>,
    enrichment: TmdbEnrichmentService,
    vodId: string | number,
    isCurrentRequest: () => boolean = () => true,
    memory?: XtreamTmdbMergeMemory
): Promise<void> {
    if (!enrichment.isEnabled()) {
        return;
    }

    const playlistId = store.currentPlaylist?.()?.id;
    const matchIdentity = xtreamMatchIdentity(
        playlistId,
        store.selectedItem(),
        'stream_id',
        vodId
    );
    const matches = matchIdentity ? await enrichment.getMatches?.() : null;
    if (matchIdentity && !matches) return;
    if (memory && matches) memory.kept.matches = matches;
    // C204 d: the merge is kept with the choice read under the list name.
    if (memory && matchIdentity) memory.identity = matchIdentity;
    const version = matchIdentity ? matches?.version(matchIdentity) : undefined;

    const isCurrent = (): TItem | null => {
        if (
            !isCurrentRequest() ||
            (matchIdentity &&
                (matches?.version(matchIdentity) !== version ||
                    store.currentPlaylist?.()?.id !== playlistId))
        ) {
            return null;
        }
        const item = store.selectedItem();
        return item && String(item['stream_id']) === String(vodId)
            ? item
            : null;
    };

    const selected = isCurrent();
    // The provider's own sheet, even when the one on screen was drawn merged
    // already (C145 d1 bis): the search and a later match start from it.
    const info = memory
        ? (memory.providerInfo as XtreamVodInfo | null)
        : vodInfoForEnrichment(selected);
    if (!selected || !info) {
        return;
    }

    if (matchIdentity && matches)
        matches.register(store, matchIdentity, async () => {
            const current = store.selectedItem();
            if (
                !isCurrentRequest() ||
                store.currentPlaylist?.()?.id !== playlistId ||
                String(current?.['stream_id']) !== String(vodId)
            )
                return;
            store.setSelectedItem({ ...current, info } as unknown as TItem);
            await enrichVodSelectionWithTmdb(
                store,
                enrichment,
                vodId,
                isCurrentRequest,
                memory
            );
        });

    const details = await enrichment.enrichMovie({
        tmdbId: info.tmdb_id,
        title: info.name,
        originalTitle: info.o_name,
        year: extractYear(info.releasedate, info.name),
        // C204 c: namesakes are parted by the sheet, then the list poster.
        providerSheet: info,
        providerPoster:
            typeof selected['stream_icon'] === 'string'
                ? selected['stream_icon']
                : null,
        ...(matchIdentity ? { matchIdentity } : {}),
    });
    if (!details) {
        return;
    }

    const mergers = await loadTmdbMergers().catch(() => null);
    if (!mergers) return;

    const current = isCurrent();
    const currentInfo = vodInfoForEnrichment(current);
    if (!current || !currentInfo) {
        return;
    }

    try {
        const merged = preserveXtreamProviderIdentity(
            info,
            mergers.mergeVodInfoWithTmdb(
                showsKeptTmdbMerge(memory, currentInfo) ? info : currentInfo,
                details
            ),
            !!matchIdentity && matches?.read(matchIdentity)?.mode === 'manual'
        );
        const toDraw = keepTmdbMerge(
            memory,
            info,
            version,
            enrichment,
            merged,
            current['info']
        );
        if (toDraw === null) return;
        store.setSelectedItem({
            ...current,
            info: toDraw,
        } as unknown as TItem);
    } catch (error) {
        // Never degrade provider data over a malformed payload shape
        console.warn('[TMDB] VOD merge failed:', error);
    }
}

export async function enrichSerialSelectionWithTmdb<
    TItem extends SelectionRecord,
>(
    store: EnrichableSelectionStore<TItem>,
    enrichment: TmdbEnrichmentService,
    serialId: string | number,
    isCurrentRequest: () => boolean = () => true,
    memory?: XtreamTmdbMergeMemory
): Promise<void> {
    const pass = ++sondePasses;
    const out = (what: string) =>
        say(`série ${serialId}, passe ${pass} : ${what}`);
    out('part');
    if (!enrichment.isEnabled()) {
        out('ABANDON, TMDB éteint');
        return;
    }

    const playlistId = store.currentPlaylist?.()?.id;
    const matchIdentity = xtreamMatchIdentity(
        playlistId,
        store.selectedItem(),
        'series_id',
        serialId
    );
    const matches = matchIdentity ? await enrichment.getMatches?.() : null;
    if (matchIdentity && !matches) {
        out('ABANDON, les choix de fiche pas chargés');
        return;
    }
    if (memory && matches) memory.kept.matches = matches;
    // C204 d: the merge is kept with the choice read under the list name.
    if (memory && matchIdentity) memory.identity = matchIdentity;
    const version = matchIdentity ? matches?.version(matchIdentity) : undefined;

    const isCurrent = (): TItem | null => {
        if (
            !isCurrentRequest() ||
            (matchIdentity &&
                (matches?.version(matchIdentity) !== version ||
                    store.currentPlaylist?.()?.id !== playlistId))
        ) {
            return null;
        }
        const item = store.selectedItem();
        return item && String(item['series_id']) === String(serialId)
            ? item
            : null;
    };

    const selected = isCurrent() as unknown as XtreamSerieDetails | null;
    // The provider's own sheet, even when drawn merged already (C145 d1 bis).
    const info = (memory && selected ? memory.providerInfo : selected?.info) as
        XtreamSerieDetails['info'] | null | undefined;
    const why = () =>
        [
            `demande du moment ${isCurrentRequest()}`,
            `liste du moment ${store.currentPlaylist?.()?.id === playlistId}`,
            `choix inchangé ${matchIdentity ? matches?.version(matchIdentity) === version : 'sans choix'}`,
            `fiche tenue ${String(store.selectedItem()?.['series_id'])}`,
        ].join(', ');
    if (!selected || !info || Array.isArray(info)) {
        out(
            `ABANDON au départ, choisie ${!!selected}, sa fiche ${JSON.stringify(info ?? null).slice(0, 60)}, ${why()}`
        );
        return;
    }

    if (matchIdentity && matches)
        matches.register(store, matchIdentity, async () => {
            const current = store.selectedItem();
            if (
                !isCurrentRequest() ||
                store.currentPlaylist?.()?.id !== playlistId ||
                String(current?.['series_id']) !== String(serialId)
            )
                return;
            store.resetTmdbSeasonMetadata?.(serialId);
            store.setSelectedItem({
                ...current,
                info,
                episodes: selected.episodes,
                tmdb_season_overviews: undefined,
                tmdb_season_posters: undefined,
            } as unknown as TItem);
            await enrichSerialSelectionWithTmdb(
                store,
                enrichment,
                serialId,
                isCurrentRequest,
                memory
            );
        });

    if (
        !info.name?.trim() &&
        (!matchIdentity || matches?.read(matchIdentity)?.mode !== 'manual')
    ) {
        out('ABANDON, sans nom');
        return;
    }
    out(`cherche « ${info.name} », jour ${info.releaseDate}`);

    const details = await enrichment.enrichTv({
        title: info.name ?? '',
        year: extractYear(info.releaseDate, info.name),
        providerShowId: info.tmdb || info.tmdb_id,
        ...(matchIdentity ? { matchIdentity } : {}),
        ...openingSeasonAhead(store, selected, info.name, (tmdbId, season) => {
            if (isCurrent()) enrichment.askSeasonAhead(tmdbId, season);
        }),
    });
    if (!details) {
        out('ABANDON, TMDB sans réponse');
        return;
    }
    out('TMDB a répondu');

    const mergers = await loadTmdbMergers().catch(() => null);
    if (!mergers) {
        out('ABANDON, le code qui fond pas chargé');
        return;
    }

    const current = isCurrent();
    const currentInfo = (current as unknown as XtreamSerieDetails | null)?.info;
    if (!current || !currentInfo || Array.isArray(currentInfo)) {
        out(`ABANDON à la fin, ${why()}`);
        return;
    }

    try {
        const merged = preserveXtreamProviderIdentity(
            info,
            mergers.mergeSerieInfoWithTmdb(
                showsKeptTmdbMerge(memory, currentInfo) ? info : currentInfo,
                details
            ),
            !!matchIdentity && matches?.read(matchIdentity)?.mode === 'manual'
        );
        const toDraw = keepTmdbMerge(
            memory,
            info,
            version,
            enrichment,
            merged,
            currentInfo
        );
        out(
            toDraw === null
                ? 'gardé, déjà à l’écran'
                : `posé, résumé de TMDB ${JSON.stringify(toDraw).includes('TMDB overview')}`
        );
        if (toDraw === null) return;
        store.setSelectedItem({
            ...current,
            info: toDraw,
        } as unknown as TItem);
    } catch (error) {
        out(`ABANDON, la fonte a raté : ${String(error).slice(0, 200)}`);
        console.warn('[TMDB] series merge failed:', error);
    }
}

/**
 * Lazy per-season enrichment, fired when the user opens a season.
 * Requires a prior show-level match (`info.tmdb_id` set by
 * enrichSerialSelectionWithTmdb). Merges real episode names, overviews and
 * stills into `episodes[seasonKey]` by episode number, and stores the
 * TMDB season overview in `tmdb_season_overviews[seasonKey]` — the detail
 * view's fallback when the provider season overview is empty or URL junk.
 */
export async function enrichSerialSeasonWithTmdb<TItem extends SelectionRecord>(
    store: EnrichableSelectionStore<TItem>,
    enrichment: TmdbEnrichmentService,
    seasonKey: string,
    isCurrentSelection: () => boolean = () => true,
    memory?: XtreamTmdbMergeMemory
): Promise<void> {
    if (!enrichment.isEnabled() || !isCurrentSelection()) {
        return;
    }

    const selected = store.selectedItem() as unknown as
        (XtreamSerieDetails & { series_id?: string | number }) | null;
    const serialId = selected?.series_id;
    const info = selected?.info;
    const episodes = selected?.episodes?.[seasonKey];
    if (
        serialId === undefined ||
        !info ||
        Array.isArray(info) ||
        !info.tmdb_id ||
        !episodes?.length
    ) {
        return;
    }

    const playlistId = store.currentPlaylist?.()?.id;
    const matchIdentity = xtreamMatchIdentity(
        playlistId,
        selected as unknown as SelectionRecord,
        'series_id',
        serialId
    );
    const matches = matchIdentity ? await enrichment.getMatches?.() : null;
    if (!isCurrentSelection() || (matchIdentity && !matches)) return;
    const version = matchIdentity ? matches?.version(matchIdentity) : undefined;
    const isCurrentChoice = () => {
        if (!matchIdentity) return true;
        const choice = matches?.read(matchIdentity);
        return (
            store.currentPlaylist?.()?.id === playlistId &&
            matches?.version(matchIdentity) === version &&
            choice?.mode !== 'provider' &&
            (choice?.mode !== 'manual' || choice.tmdbId === info.tmdb_id)
        );
    };
    if (!isCurrentChoice()) return;

    const seasonNumber = tmdbSeasonNumber(selected, info.name, seasonKey);
    if (seasonNumber === null) return;

    const season = await enrichment.getSeason(info.tmdb_id, seasonNumber);
    const tmdbEpisodes = season?.episodes ?? [];
    const seasonOverview = season?.overview?.trim() || null;
    const seasonPoster = tmdbSeasonPosterUrl(season?.poster_path);
    if (
        (!tmdbEpisodes.length && !seasonOverview && !seasonPoster) ||
        !isCurrentSelection() ||
        !isCurrentChoice()
    ) {
        return;
    }

    const current = store.selectedItem() as unknown as
        (XtreamSerieDetails & { series_id?: string | number }) | null;
    const currentEpisodes = current?.episodes?.[seasonKey];
    if (
        !current ||
        current.info?.tmdb_id !== info.tmdb_id ||
        String(current.series_id) !== String(serialId) ||
        !currentEpisodes?.length
    ) {
        return;
    }

    try {
        const mergedEpisodes = tmdbEpisodes.length
            ? mergeEpisodesWithTmdb(currentEpisodes, tmdbEpisodes, info.name)
            : null;
        // C145 d: kept for the next opening, merged on the provider's own
        // episodes — the ones on screen may be a kept merge already.
        const provider = memory?.providerEpisodes?.[seasonKey];
        keepTmdbSeason(
            memory,
            seasonKey,
            keptTmdbSeason({
                tmdbId: info.tmdb_id,
                name: info.name,
                seasonCount: Object.keys(current.episodes ?? {}).length,
                provider,
                merged:
                    provider && tmdbEpisodes.length
                        ? mergeEpisodesWithTmdb(
                              provider,
                              tmdbEpisodes,
                              info.name
                          )
                        : null,
                overview: seasonOverview,
                poster: seasonPoster,
            }),
            enrichment
        );
        // The detail view re-fires enrichment on every selection write, so
        // a repeat cache-served run must converge: write only what actually
        // changed, or each write would schedule the next run forever.
        const episodesChanged =
            mergedEpisodes !== null &&
            JSON.stringify(mergedEpisodes) !== JSON.stringify(currentEpisodes);
        const overviewChanged =
            seasonOverview !== null &&
            current.tmdb_season_overviews?.[seasonKey] !== seasonOverview;
        const posterChanged =
            seasonPoster !== null &&
            current.tmdb_season_posters?.[seasonKey] !== seasonPoster;
        if (!episodesChanged && !overviewChanged && !posterChanged) {
            return;
        }
        store.setSelectedItem({
            ...current,
            ...(episodesChanged
                ? {
                      episodes: {
                          ...current.episodes,
                          [seasonKey]: mergedEpisodes,
                      },
                  }
                : {}),
            ...(overviewChanged
                ? {
                      tmdb_season_overviews: {
                          ...current.tmdb_season_overviews,
                          [seasonKey]: seasonOverview,
                      },
                  }
                : {}),
            ...(posterChanged
                ? {
                      tmdb_season_posters: {
                          ...current.tmdb_season_posters,
                          [seasonKey]: seasonPoster,
                      },
                  }
                : {}),
        } as unknown as TItem);
    } catch (error) {
        console.warn('[TMDB] season merge failed:', error);
    }
}
