import { observeActivityChanges } from '@iptvnator/services/activity-changes';
import { DestroyRef } from '@angular/core';
import { inject } from '@angular/core';
import { signalStore, withMethods, withHooks } from '@ngrx/signals';
import {
    XtreamSerieDetails,
    XtreamVodDetails,
} from '@iptvnator/shared/interfaces';

import { withFavorites } from '../with-favorites.feature';
import { withRecentItems } from '../with-recent-items';

import { XTREAM_DATA_SOURCE } from '../data-sources/xtream-data-source.interface';
import { XtreamApiService } from '../services/xtream-api.service';

import {
    observeContentLanguageChanges,
    TmdbEnrichmentService,
    XTREAM_OPEN_CATALOGS,
} from '@iptvnator/services';
import { createLogger } from '@iptvnator/portal/shared/util/logger';
import {
    withContent,
    withEpg,
    withHiddenTitles,
    withMutedTitles,
    withPlaybackPositions,
    withPlayer,
    withPortal,
    withSearch,
    withSelection,
    tmdbEpisodeMetadataPending,
    tmdbSeasonMetadataKey,
    tmdbShowMetadataKey,
    withRetiredHideWatchedKeys,
    withTmdbEpisodeMetadata,
} from './features';

import {
    createXtreamDetailsRequestGuard,
    requestXtreamDetails,
    xtreamDetailsAnswerKey,
    xtreamSerieEpisodesDiffer,
} from './xtream-details-request-guard';
import { askSeriesInfo, askVodInfo } from './xtream-detail-ask';
import { stripXtreamSerieInfoPlaceholders } from './xtream-detail-metadata';
import { XtreamKeptSheets } from './xtream-kept-sheets';
import { releaseWhenRemoved } from './xtream-removal-reset';
import { vodInfoForEnrichment } from './xtream-tmdb-kept-merges';

/** Facade composing the Xtream feature stores and cross-feature workflows. */
export const XtreamStore = signalStore(
    { providedIn: 'root' },

    // Compose all features
    withPortal(),
    withContent(),
    withPlaybackPositions(),
    withMutedTitles(),
    withHiddenTitles(),
    // « Masquer les vus » left (29 Nov); its saved choices go at start (C348 a).
    withRetiredHideWatchedKeys(),
    withSelection(),
    withSearch(),
    withEpg(),
    withPlayer(),
    withFavorites(),
    withRecentItems(),
    withTmdbEpisodeMetadata(),

    // Cross-feature methods & orchestration
    withMethods((store) => {
        const xtreamApiService = inject(XtreamApiService);
        const dataSource = inject(XTREAM_DATA_SOURCE);
        const tmdbEnrichment = inject(TmdbEnrichmentService);
        const logger = createLogger('XtreamStore');
        const detailsRequestGuard = createXtreamDetailsRequestGuard(
            () => store.currentPlaylist()?.id
        );
        // C145 d1: the sheets opened before, their TMDB merges and the film
        // sheet's code — a kept answer implies it is here, so a film opened
        // again is drawn in the same task.
        const kept = inject(XtreamKeptSheets);
        const requestHooks = (isCurrent: () => boolean, failure: string) => ({
            isCurrent,
            setLoading: (loading: boolean) =>
                store.setIsLoadingDetails(loading),
            clear: () => store.setSelectedItem(null),
            warn: (message: string, error: unknown) =>
                logger.warn(message, error),
            fail: (error: unknown) => {
                logger.error(failure, error);
                // The status and code too (3R-FICHE-HORS-LIGNE-F5): the sheet
                // says why it did not come — no answer, the provider silent.
                store.setDetailsError(
                    error instanceof Error ? error.message : 'Unknown error',
                    error
                );
            },
        });
        const enrichDetails = (
            isCurrent: () => boolean,
            enrich: (
                helpers: typeof import('./xtream-tmdb-enrichment')
            ) => Promise<void>
        ): Promise<void> =>
            import('./xtream-tmdb-enrichment')
                .then((helpers) => (isCurrent() ? enrich(helpers) : undefined))
                .catch((error) => logger.warn('TMDB unavailable', error));
        return {
            cancelDetailsRequest(): void {
                detailsRequestGuard.invalidate();
                store.setIsLoadingDetails(false);
            },

            /**
             * C145 d1: the playlist's sheets kept on disk, read back once a
             * session — after its catalog, never before it: no card waits.
             */
            restoreKeptSheets(): void {
                const playlistId = store.currentPlaylist()?.id;
                if (playlistId) void kept.restore(playlistId);
            },

            /**
             * Full store reset for switching between playlists
             */
            resetStore(newPlaylistId?: string): void {
                detailsRequestGuard.invalidate();
                // Clear the session cache for the playlist we're leaving so
                // stale data cannot bleed into the new playlist (PWA path).
                const leavingPlaylistId = store.playlistId();
                const preserveCancelledBlock =
                    Boolean(newPlaylistId) &&
                    leavingPlaylistId === newPlaylistId &&
                    store.contentInitBlockReason() === 'cancelled';
                if (leavingPlaylistId) {
                    dataSource.clearSessionCache(leavingPlaylistId);
                }

                store.resetPortal();
                store.resetContent();
                store.resetSelection();
                store.resetPlaybackPositions();
                store.resetSearchResults();
                store.clearEpg();
                store.resetPlayer();

                if (newPlaylistId) {
                    store.setPlaylistId(newPlaylistId);
                }

                if (preserveCancelledBlock) {
                    store.setContentInitBlockReason('cancelled');
                }
            },

            /**
             * Initialize the store for a playlist
             */
            async initialize(): Promise<void> {
                await Promise.all([
                    store.fetchPlaylist(),
                    store.prepareRecentActions(),
                ]);
                await store.checkPortalStatus();
                await store.initializeContent();
                const playlist = store.currentPlaylist();
                if (playlist) {
                    void store.loadAllPositions(playlist.id).catch((error) => {
                        logger.warn('Failed to load playback positions', error);
                    });
                }
            },

            /**
             * Fetch Xtream playlist (convenience alias)
             */
            async fetchXtreamPlaylist(): Promise<void> {
                await store.fetchPlaylist();
            },

            /**
             * Fetch VOD details with metadata
             * Accepts object format for backward compatibility with rxMethod callers.
             * `refresh` (C139 a, « Réessayer »): the sheet stays as it is
             * while the provider is asked again. Settles once its answer is
             * handled. `quiet` (3R-FICHE-HORS-LIGNE-F5): the sheet's own
             * retry, by itself — its failure has no toast, the sheet's line
             * says why.
             */
            fetchVodDetailsWithMetadata(params: {
                vodId: string;
                categoryId: number;
                refresh?: boolean;
                quiet?: boolean;
            }): Promise<void> {
                const playlist = store.currentPlaylist();
                if (!playlist) return Promise.resolve();
                const isCurrentRequest = detailsRequestGuard.begin(playlist.id);
                const credentials = {
                    serverUrl: playlist.serverUrl,
                    username: playlist.username,
                    password: playlist.password,
                    userAgent: playlist.userAgent?.trim() || undefined,
                };

                const showVodDetails = (
                    vodDetails: XtreamVodDetails,
                    {
                        resolveXtreamVodDetailsSelection,
                        applyRecoveredXtreamVodCatalogItem,
                    }: typeof import('./xtream-details-request')
                ): void => {
                    const { recovery, selection } =
                        resolveXtreamVodDetailsSelection({
                            apiService: xtreamApiService,
                            currentCategories: store.vodCategories(),
                            currentCategoriesPlaylistId:
                                store.vodCategoriesPlaylistId(),
                            currentStreams: store.vodStreams(),
                            currentStreamsPlaylistId:
                                store.vodStreamsPlaylistId(),
                            credentials,
                            dataSource,
                            isCurrent: isCurrentRequest,
                            playlistId: playlist.id,
                            routeCategoryId: params.categoryId,
                            vodDetails,
                            vodId: params.vodId,
                        });
                    if (!isCurrentRequest()) return;
                    store.setSelectedCategory(params.categoryId);
                    // A retry keeps the failure on screen until an answer
                    // (3R-FICHE-HORS-LIGNE-F5): the answer clears it.
                    store.setDetailsError(null);
                    const tmdb = kept.tmdbSheet(
                        'vod',
                        playlist.id,
                        params.vodId,
                        vodInfoForEnrichment(selection)
                    );
                    store.setSelectedItem(tmdb.draw(selection));
                    void enrichDetails(isCurrentRequest, (helpers) =>
                        helpers.enrichVodSelectionWithTmdb(
                            store,
                            tmdbEnrichment,
                            params.vodId,
                            isCurrentRequest,
                            tmdb.memory
                        )
                    );

                    if (!recovery) {
                        return;
                    }

                    void recovery.then(
                        ({ recoveredCatalogItem, recoveryError }) => {
                            if (!isCurrentRequest()) {
                                return;
                            }
                            if (recoveryError) {
                                logger.warn(
                                    'Failed to recover sparse VOD playback source from the catalog',
                                    recoveryError
                                );
                                return;
                            }
                            if (!recoveredCatalogItem) {
                                return;
                            }

                            const recoveredSelection =
                                applyRecoveredXtreamVodCatalogItem(
                                    store.selectedItem(),
                                    recoveredCatalogItem,
                                    params.vodId
                                );
                            if (recoveredSelection) {
                                store.setSelectedItem(recoveredSelection);
                            }
                        }
                    );
                };

                // A retry (`refresh`) keeps the failure and its cause on
                // screen while it asks: no flicker to the wait, the reason
                // changes only with the answer (3R-FICHE-HORS-LIGNE-F5).
                if (!params.refresh) store.setDetailsError(null);
                return requestXtreamDetails<XtreamVodDetails>(kept.answers, {
                    ...requestHooks(
                        isCurrentRequest,
                        'Error fetching VOD details'
                    ),
                    refresh: params.refresh,
                    key: xtreamDetailsAnswerKey(
                        'vod',
                        playlist.id,
                        params.vodId
                    ),
                    request: () =>
                        askVodInfo(xtreamApiService, credentials, params),
                    // Read when the sheet is asked: kept sheets read back since
                    // the click bring the film sheet's code with them.
                    get drawNow() {
                        const helpers = kept.vodHelpers();
                        return helpers
                            ? (answer: XtreamVodDetails) =>
                                  showVodDetails(answer, helpers)
                            : null;
                    },
                    prepare: async () => {
                        const loaded = await kept.loadVodHelpers();
                        return (answer) => showVodDetails(answer, loaded);
                    },
                    // C145 d1: the sheet stays; « Lire » never takes a
                    // playback source the provider has since changed.
                    // A kept answer on screen implies its helpers are here.
                    applyNewer: (_shown, newer) =>
                        kept.applyNewerVodSource(store, newer, params.vodId),
                });
            },

            /**
             * Fetch series details with metadata
             * Accepts object format for backward compatibility with rxMethod callers.
             * `refresh` (« Réessayer », 3R-FICHE-HORS-LIGNE-F5): the sheet
             * stays as it is while the provider is asked again. Settles
             * once its answer is handled. `quiet`: the sheet's own retry,
             * without a toast, as for a film.
             */
            fetchSerialDetailsWithMetadata(params: {
                serialId: string;
                categoryId: number;
                refresh?: boolean;
                quiet?: boolean;
            }): Promise<void> {
                const playlist = store.currentPlaylist();
                if (!playlist) return Promise.resolve();
                const isCurrentRequest = detailsRequestGuard.begin(playlist.id);
                const credentials = {
                    serverUrl: playlist.serverUrl,
                    username: playlist.username,
                    password: playlist.password,
                    userAgent: playlist.userAgent?.trim() || undefined,
                };

                const showSeriesDetails = (
                    serialDetails: XtreamSerieDetails
                ): void => {
                    store.setSelectedCategory(params.categoryId);
                    // A retry keeps the failure on screen until an answer
                    // (3R-FICHE-HORS-LIGNE-F5): the answer clears it.
                    store.setDetailsError(null);
                    const info = stripXtreamSerieInfoPlaceholders(
                        serialDetails?.info
                    );
                    const tmdb = kept.tmdbSheet(
                        'series',
                        playlist.id,
                        params.serialId,
                        info && !Array.isArray(info) ? info : null
                    );
                    const sheet = tmdb.drawSeries({
                        ...serialDetails,
                        info,
                        series_id: params.serialId,
                    });
                    store.setSelectedItem(sheet.item);
                    // C145 d: seasons drawn whole never turn to skeletons.
                    store.resetTmdbSeasonMetadata(
                        params.serialId,
                        sheet.seasons
                    );
                    void store.trackTmdbEpisodeMetadata(
                        tmdbShowMetadataKey(params.serialId),
                        enrichDetails(isCurrentRequest, (helpers) =>
                            helpers.enrichSerialSelectionWithTmdb(
                                store,
                                tmdbEnrichment,
                                params.serialId,
                                isCurrentRequest,
                                tmdb.memory
                            )
                        ),
                        { keepSettled: sheet.seasons !== null }
                    );
                };

                // A retry (`refresh`) keeps the failure and its cause on
                // screen while it asks (3R-FICHE-HORS-LIGNE-F5).
                if (!params.refresh) store.setDetailsError(null);
                return requestXtreamDetails<XtreamSerieDetails>(kept.answers, {
                    ...requestHooks(
                        isCurrentRequest,
                        'Error fetching series details'
                    ),
                    refresh: params.refresh,
                    key: xtreamDetailsAnswerKey(
                        'series',
                        playlist.id,
                        params.serialId
                    ),
                    request: () =>
                        askSeriesInfo(xtreamApiService, credentials, params),
                    drawNow: showSeriesDetails,
                    // C145 d1: the head stays; an episode out since is
                    // listed at once, never one opening later.
                    applyNewer: (shown, newer) => {
                        if (xtreamSerieEpisodesDiffer(shown, newer))
                            showSeriesDetails({ ...newer, info: shown.info });
                    },
                });
            },

            /**
             * Lazy TMDB enrichment of one season's episodes (real names,
             * overviews, stills). Fired by the detail view when the user
             * opens a season; a no-op without a show-level TMDB match.
             */
            enrichSelectedSerialSeason(seasonKey: string): void {
                const playlistId = store.currentPlaylist()?.id;
                if (!playlistId) {
                    return;
                }
                const seriesId = (
                    store.selectedItem() as { series_id?: string | number }
                )?.series_id;
                const isCurrent = () =>
                    store.currentPlaylist()?.id === playlistId &&
                    String(store.selectedItem()?.series_id) ===
                        String(seriesId);
                const work = enrichDetails(isCurrent, (helpers) =>
                    helpers.enrichSerialSeasonWithTmdb(
                        store,
                        tmdbEnrichment,
                        seasonKey,
                        isCurrent,
                        kept.tmdbSheet.opened(playlistId, seriesId)
                    )
                );
                void (seriesId === undefined
                    ? work
                    : store.trackTmdbEpisodeMetadata(
                          tmdbSeasonMetadataKey(seriesId, seasonKey),
                          work,
                          { keepSettled: true }
                      ));
            },

            /** See `tmdbEpisodeMetadataPending`. */
            isTmdbEpisodeMetadataPending(seasonKey: string): boolean {
                return tmdbEpisodeMetadataPending(
                    store.selectedItem(),
                    tmdbEnrichment,
                    store.tmdbEpisodeMetadata,
                    seasonKey
                );
            },
        };
    }),
    withHooks((store) => ({
        onInit() {
            inject(DestroyRef).onDestroy(
                observeActivityChanges(() => {
                    const id = store.currentPlaylist()?.id;
                    if (id)
                        void store.loadAllPositions(id).catch(() => undefined);
                })
            );
            // "Show French content only" changed: the categories and the
            // loaded streams were filtered under the other value.
            inject(DestroyRef).onDestroy(
                // Both reloads return at once while no source is open.
                observeContentLanguageChanges(() => {
                    void store
                        .reloadCategories()
                        .then(() => store.reloadCachedContent())
                        .catch(() => undefined);
                })
            );
            // R5-cache (C207 b; « Actualiser », C216 a): the day's update or
            // « Actualiser » changed the open account's catalogs in place;
            // they find it here, give it its day and have its lists read them
            // again (`tellOpenCatalogs`). Joining only: what they do loads
            // with them, never on the startup files (R-octets-initiaux).
            const openCatalogs = inject(XTREAM_OPEN_CATALOGS);
            openCatalogs.add(store);
            inject(DestroyRef).onDestroy(() => openCatalogs.delete(store));
            // 3B-REPRISE-APRES-SUPPR: a deleted account leaves the store.
            releaseWhenRemoved(store);
        },
    }))
);

// Type alias for the store
export type XtreamStoreType = InstanceType<typeof XtreamStore>;
