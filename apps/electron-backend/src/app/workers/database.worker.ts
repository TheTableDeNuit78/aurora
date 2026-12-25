import { getWorkerSqlite } from './database.worker-connection';
import {
    beginCatalogChangeApart,
    catalogRevision,
    endCatalogChangeApart,
    noteCatalogChange,
    trackCatalogRevision,
} from './catalog-revision';
import {
    isDatabaseCheckOperation,
    runDatabaseCheckOperation,
} from './database-check.worker-ops';
import {
    XTREAM_CONTENT_AS_COLUMNS,
    xtreamContentToColumns,
} from '@iptvnator/shared/interfaces';
import type {
    ElectronBridgeFavoriteReorderUpdate,
    HeardFrenchEntry,
    ProgrammeSearchRequest,
    SoundTracksOfTitle,
    XtreamFavoriteRemovalRef,
} from '@iptvnator/shared/interfaces';
import { migrateAppPlaylists } from '../database/operations/playlist-migration.operations';
import {
    closeWorkerDatabase,
    flushWorkerSqlStatementCount,
    getWorkerDatabase,
} from './database.worker-connection';
import { parentPort, workerData } from 'worker_threads';
import { readBackHeard } from '../services/firebase-backup/backup-heard-apart';
import type { HeardReadBackRequest } from '../services/firebase-backup/backup-heard-apart';
import {
    heardFrenchTitles,
    reloadHeardFrenchOnNextRead,
    setFrenchContentOnlyFilter,
} from '../database/content-language-filter';
import type {
    AccountTakeoverChoice,
    ContentMetadataPatch,
    VodSourcePin,
    XtreamBackupFavoriteItem,
    XtreamBackupRecentlyViewedItem,
} from '@iptvnator/shared/interfaces';
import type {
    DbOperationEvent,
    DbWorkerIncomingMessage,
    DbWorkerMessage,
    DbWorkerRequestMessage,
} from './database-worker.types';
import {
    DB_LONG_READ_OPERATIONS,
    DB_OPERATION_NAMES,
    DB_OPERATION_PHASES,
} from './database-worker.types';
import {
    getAllCategories,
    getCategories,
    hasCategories,
    saveCategories,
    updateCategoryVisibility,
} from '../database/operations/category.operations';
import {
    addFavorite,
    getAllGlobalFavorites,
    getFavorites,
    getFavoritesForBackup,
    isFavorite,
    removeFavorite,
    reorderGlobalFavorites,
} from '../database/operations/favorites.operations';
import {
    clearXtreamImportCache,
    getContent,
    countContentByType,
    getContentByXtreamId,
    getContentByXtreamIds,
    getGlobalRecentlyAdded,
    hasContent,
    saveContent,
    searchContent,
} from '../database/operations/content.operations';
import {
    getPhoneCatalogText,
    getPhoneRecentlyAdded,
} from '../database/operations/phone-catalog.operations';
import {
    handedOver,
    type PhoneCatalogText,
} from '../database/operations/phone-catalog-text';
import { setContentMetadataIfMissing } from '../database/operations/content-metadata.operations';
import { pictureSitesOfAccounts } from '../database/operations/picture-sites.operations';
import { searchProgrammes } from '../database/operations/programme-search.operations';
import { titlesToldApartByCountryInPlaylist } from '../database/operations/title-countries.operations';
import {
    replaceAllPlaybackPositions,
    clearPlaybackPosition,
    clearPlaybackPositionsBatch,
    getAllPlaybackPositions,
    getPlaybackPosition,
    getRecentPlaybackPositions,
    getSeriesPlaybackPositions,
    savePlaybackPosition,
    savePlaybackPositionsBatch,
} from '../database/operations/playback-position.operations';
import {
    createPlaylist,
    deleteAllPlaylists,
    deletePlaylist,
    getAppPlaylist,
    getAppPlaylistFavoriteChannels,
    getAppPlaylistMetas,
    getAppPlaylists,
    getStoredAppPlaylist,
    getAppState,
    getPlaylist,
    setAppState,
    type AppPlaylistGetPhaseCapture,
    type AppPlaylistUpsertPhaseCapture,
    updatePlaylist,
    upsertAppPlaylist,
    upsertAppPlaylists,
} from '../database/operations/playlist.operations';
import { setPlaylistServerTimezone } from '../database/operations/playlist-server-timezone.operations';
import {
    getFrenchAudioCandidates,
    withHeardFrenchTakenBack,
    writeFrenchAudioVerdicts,
} from '../database/operations/french-audio-candidates.operations';
import {
    noteSoundTracks,
    soundTracksToRead,
} from '../database/operations/sound-tracks.operations';
import {
    accountsNeedingSeriesBackdrops,
    fillSeriesBackdrops,
} from '../database/operations/xtream-series-backdrop-fill';
import { checkXtreamCatalogConnection } from '../database/operations/xtream-catalog-state';
import type {
    XtreamCatalogStateCondition,
    XtreamContentType,
} from '@iptvnator/shared/interfaces';
import {
    addRecentItem,
    clearPlaylistRecentItems,
    clearRecentlyViewed,
    getRecentItems,
    getRecentlyViewed,
    removeRecentItem,
    removeRecentItemsBatch,
} from '../database/operations/recently-viewed.operations';
import {
    applyAccountTakeover,
    previewAccountTakeover,
} from '../database/operations/account-takeover.operations';
import { matchTitles } from '../database/operations/title-match.operations';
import {
    findTitleSources,
    type FindTitleSourcesRequest,
} from '../database/operations/title-sources.operations';
import {
    clearTmdbMetadata,
    getTmdbCacheStats,
    getTmdbMetadata,
    setTmdbMetadata,
} from '../database/operations/tmdb.operations';
import {
    forgetFrenchNames,
    getTmdbCardPosters,
    getTmdbCardTitleCandidates,
    getTmdbCardTitles,
    readFrenchNamesAgain,
    readFrenchNamesOnce,
    setTmdbCardTitles,
} from '../database/operations/tmdb-card-titles.operations';
import {
    getTmdbCardProviderPosters,
    getTmdbCardTitlesOfMatch,
    getTmdbCardTitlesUnnamed,
} from '../database/operations/tmdb-card-title-copies.operations';
import { getTmdbCardSheetSource } from '../database/operations/tmdb-card-sheet-source.operations';
import { createPlaceholderPlaylistCleanup } from '../database/operations/placeholder-playlists';
import type {
    TmdbCardTitleCandidate,
    TmdbCardTitleVerdict,
} from '@iptvnator/shared/interfaces';
import {
    clearVodSourcePin,
    getVodSourcePin,
    clearVodSourcePinsForPlaylist,
    replaceVodSourcePinsForPlaylist,
    listVodSourcePinsForPlaylist,
    setVodSourcePin,
} from '../database/operations/vod-source-pin.operations';
import {
    forgetXtreamDetailAnswers,
    getXtreamDetailAnswers,
    keepXtreamDetailAnswer,
} from '../database/operations/xtream-detail-answers.operations';
import {
    besideTheClicks,
    canSyncCatalogApart,
    syncXtreamCatalogAnswers,
} from '../database/operations/xtream-catalog-answers';
import {
    deleteXtreamContent,
    restoreXtreamUserData,
    restoreXtreamFavorites,
} from '../database/operations/xtream.operations';
import {
    armWorkerPerformanceCapture,
    executeWithWorkerPerformanceCapture,
    registerDatabaseWorkerPerformanceCapture,
    releaseDatabaseWorkerPerformanceCapture,
    stampWorkerPerformanceResponsePostedEpoch,
    startWorkerPerformanceCapture,
    type WorkerPerformanceCapture,
} from './worker-performance-capture';
import {
    captureWorkerPerformancePhase,
    captureWorkerPerformancePhaseAsync,
    createWorkerPerformancePhaseAdapter,
} from './worker-performance-phase';
import {
    handleDatabaseWorkerPostGcHeapRequest,
    isDatabaseWorkerPostGcHeapRequest,
} from './database-worker-post-gc-heap';
import { publishDatabaseWorkerCancelReceipt } from './database-worker-cancel-receipt';
import {
    createProgressEventThrottle,
    type ProgressEventThrottle,
} from './operation-progress-throttle';

const loggerLabel = '[DB Worker]';
// Seeded by the main process so a (re)started worker filters before its
// first read; the `french-content-only` message updates it afterwards.
setFrenchContentOnlyFilter(
    (workerData as { frenchContentOnly?: unknown } | undefined)
        ?.frenchContentOnly === true
);
const batchDelayMs = Number.parseInt(
    process.env['IPTVNATOR_DB_WORKER_BATCH_DELAY_MS'] ?? '0',
    10
);
/**
 * Shortest gap between two progress events of one operation. Phase starts,
 * phase completions and terminal events are never held back; see
 * `operation-progress-throttle.ts`.
 */
const progressEventMinIntervalMs = 100;

type ActiveOperationState = {
    cancelled: boolean;
    performanceRequestId?: string;
};

type PreRegisteredActiveOperation = {
    operationId: string;
    state: ActiveOperationState;
};

type OperationController = {
    control: {
        checkpoint: () => Promise<void>;
        onProgress: (progress: {
            phase: string;
            current?: number;
            total?: number;
            increment?: number;
        }) => Promise<void>;
    };
    emitStarted: (event: Partial<DbOperationEvent> & { phase: string }) => void;
    emitCompleted: (
        event?: Partial<DbOperationEvent> & { phase?: string }
    ) => void;
    emitCancelled: (
        event?: Partial<DbOperationEvent> & { phase?: string }
    ) => void;
    emitError: (
        error: unknown,
        event?: Partial<DbOperationEvent> & { phase?: string }
    ) => void;
    cleanup: () => void;
};

const activeOperations = new Map<string, ActiveOperationState>();
const activePerformanceCaptures = new Set<WorkerPerformanceCapture>();
const placeholderPlaylists = createPlaceholderPlaylistCleanup();

if (!parentPort) {
    throw new Error('Database worker must be started with a parent port');
}

function createAbortError(message: string): Error {
    const error = new Error(message);
    error.name = 'AbortError';
    return error;
}

function isAbortError(error: unknown): boolean {
    return error instanceof Error && error.name === 'AbortError';
}

function serializeError(error: unknown) {
    if (error instanceof Error) {
        // 4-24 c: SQLite's code (SQLITE_CORRUPT…) crosses the thread, so
        // the main process tells a damaged base from a busy one.
        const code = (error as { code?: unknown }).code;
        return {
            name: error.name,
            message: error.message,
            stack: error.stack,
            ...(typeof code === 'string' ? { code } : {}),
        };
    }

    return {
        message: String(error),
    };
}

/** `memory`: handed over with the message, not copied. */
function postMessage(message: DbWorkerMessage, memory?: ArrayBuffer[]): void {
    flushWorkerSqlStatementCount();
    if (memory) parentPort?.postMessage(message, memory);
    else parentPort?.postMessage(message);
}

function postEvent(requestId: string, event: DbOperationEvent): void {
    postMessage({
        type: 'event',
        requestId,
        event,
    });
}

async function pauseBetweenBatches(): Promise<void> {
    if (batchDelayMs <= 0) {
        await new Promise<void>((resolve) => setImmediate(resolve));
        return;
    }

    await new Promise((resolve) => setTimeout(resolve, batchDelayMs));
}

function createOperationController(
    config: {
        operationId?: string;
        operation: string;
        playlistId?: string;
        requestId: string;
        cancellable?: boolean;
    },
    preRegisteredState?: ActiveOperationState
): OperationController {
    const { operationId, operation, playlistId, requestId } = config;
    const cancellable = config.cancellable ?? true;
    const activeState =
        operationId && cancellable
            ? (preRegisteredState ?? { cancelled: false })
            : null;

    if (operationId && activeState) {
        activeOperations.set(operationId, activeState);
    }

    let lastEvent: Partial<DbOperationEvent> = {};
    const progressThrottle = createProgressEventThrottle({
        minIntervalMs: progressEventMinIntervalMs,
    });

    const send = (
        status: DbOperationEvent['status'],
        event: Partial<DbOperationEvent> = {}
    ): void => {
        const mergedEvent: DbOperationEvent = {
            operationId,
            operation,
            playlistId,
            status,
            phase: event.phase ?? lastEvent.phase,
            current: event.current ?? lastEvent.current,
            total: event.total ?? lastEvent.total,
            increment: event.increment,
            error: event.error,
        };

        lastEvent = {
            phase: mergedEvent.phase,
            current: mergedEvent.current,
            total: mergedEvent.total,
        };
        postEvent(requestId, mergedEvent);
    };

    const checkpoint = async (): Promise<void> => {
        if (activeState?.cancelled) {
            throw createAbortError(`Operation "${operation}" was cancelled`);
        }

        await pauseBetweenBatches();

        if (activeState?.cancelled) {
            throw createAbortError(`Operation "${operation}" was cancelled`);
        }
    };

    const sendProgress = (
        updates: ReturnType<ProgressEventThrottle['push']>
    ): void => {
        for (const update of updates) {
            send('progress', update);
        }
    };

    return {
        control: {
            checkpoint,
            onProgress: async (progress) => {
                sendProgress(progressThrottle.push(progress));
            },
        },
        emitStarted: (event) => {
            send('started', event);
        },
        emitCompleted: (event) => {
            sendProgress(progressThrottle.flush());
            send('completed', event);
        },
        emitCancelled: (event) => {
            sendProgress(progressThrottle.flush());
            send('cancelled', event);
        },
        emitError: (error, event) => {
            sendProgress(progressThrottle.flush());
            send('error', {
                ...event,
                error: error instanceof Error ? error.message : String(error),
            });
        },
        cleanup: () => {
            if (
                operationId &&
                activeOperations.get(operationId) === activeState
            ) {
                activeOperations.delete(operationId);
            }
        },
    };
}

async function executeTrackedOperation<TResult>(
    config: Parameters<typeof createOperationController>[0],
    handler: (controller: OperationController) => Promise<TResult>,
    preRegisteredState?: ActiveOperationState
): Promise<TResult> {
    const controller = createOperationController(config, preRegisteredState);

    try {
        return await handler(controller);
    } catch (error) {
        if (isAbortError(error)) {
            controller.emitCancelled();
        } else {
            controller.emitError(error);
        }
        throw error;
    } finally {
        controller.cleanup();
    }
}

function preRegisterCancellableOperation(
    message: DbWorkerRequestMessage
): PreRegisteredActiveOperation | null {
    switch (message.operation) {
        case 'DB_SAVE_CONTENT':
        case 'DB_SYNC_XTREAM_CATALOG':
        case 'DB_DELETE_PLAYLIST':
        case 'DB_DELETE_XTREAM_CONTENT':
        case 'DB_RESTORE_XTREAM_USER_DATA':
            break;
        default:
            return null;
    }

    if (
        typeof message.payload !== 'object' ||
        message.payload === null ||
        Array.isArray(message.payload)
    ) {
        return null;
    }
    const operationId = (message.payload as Record<string, unknown>)[
        'operationId'
    ];
    if (typeof operationId !== 'string' || operationId.length === 0) {
        return null;
    }

    const state: ActiveOperationState = { cancelled: false };
    activeOperations.set(operationId, state);
    return { operationId, state };
}

function releasePreRegisteredOperation(
    operation: PreRegisteredActiveOperation | null
): void {
    if (
        operation &&
        activeOperations.get(operation.operationId) === operation.state
    ) {
        activeOperations.delete(operation.operationId);
    }
}

async function executeRequest(
    message: DbWorkerRequestMessage,
    preRegisteredState?: ActiveOperationState,
    performanceCapture: WorkerPerformanceCapture | null = null
) {
    const db = await getWorkerDatabase();
    // A worker of its own goes once it answered: neither a search nor a list
    // is asked of it, and a deletion it began would be cut short.
    if (
        !(DB_LONG_READ_OPERATIONS as readonly string[]).includes(
            message.operation
        )
    ) {
        // C144 a: the searches' French names, read once, at rest: no
        // request waits for them but a search.
        readFrenchNamesOnce(db);
        // 3B-SUPPR-COMPTE-BLOQUE: the « Imported Playlist » rows IPTVnator's
        // position save made, hidden before any list is read, then deleted.
        placeholderPlaylists.scanOnce(db, getWorkerSqlite);
    }

    switch (message.operation) {
        case 'DB_HAS_CATEGORIES': {
            const payload = message.payload as {
                playlistId: string;
                type: 'live' | 'movies' | 'series';
            };
            return hasCategories(db, payload.playlistId, payload.type);
        }

        case 'DB_GET_CATEGORIES': {
            const payload = message.payload as {
                playlistId: string;
                type: 'live' | 'movies' | 'series';
            };
            const capturePhase =
                createWorkerPerformancePhaseAdapter(performanceCapture);
            return getCategories(
                db,
                payload.playlistId,
                payload.type,
                capturePhase
            );
        }

        case 'DB_SAVE_CATEGORIES': {
            const payload = message.payload as {
                playlistId: string;
                categories: Array<{
                    category_name: string;
                    category_id: string | number;
                }>;
                type: 'live' | 'movies' | 'series';
                hiddenCategoryXtreamIds?: number[];
            };
            const capturePhase =
                createWorkerPerformancePhaseAdapter(performanceCapture);
            return saveCategories(
                db,
                payload.playlistId,
                payload.categories,
                payload.type,
                payload.hiddenCategoryXtreamIds,
                capturePhase
            );
        }

        case 'DB_GET_ALL_CATEGORIES': {
            const payload = message.payload as {
                playlistId: string;
                type: 'live' | 'movies' | 'series';
            };
            return getAllCategories(db, payload.playlistId, payload.type);
        }

        case 'DB_UPDATE_CATEGORY_VISIBILITY': {
            const payload = message.payload as {
                categoryIds: number[];
                hidden: boolean;
                explicit?: boolean;
            };
            return updateCategoryVisibility(
                db,
                payload.categoryIds,
                payload.hidden,
                payload.explicit === true
            );
        }

        case 'DB_HAS_CONTENT': {
            const payload = message.payload as {
                playlistId: string;
                type: 'live' | 'movie' | 'series';
            };
            return hasContent(db, payload.playlistId, payload.type);
        }

        case 'DB_COUNT_CONTENT_BY_TYPE': {
            const payload = message.payload as { playlistId: string };
            return countContentByType(db, payload.playlistId);
        }

        case 'DB_GET_CATALOG_REVISION':
            return catalogRevision();

        case 'DB_TITLES_TOLD_APART_BY_COUNTRY': {
            const payload = message.payload as { playlistId: string };
            return titlesToldApartByCountryInPlaylist(db, payload.playlistId);
        }

        case 'DB_SEARCH_PROGRAMMES':
            return searchProgrammes(
                db,
                message.payload as ProgrammeSearchRequest
            );

        case 'DB_GET_CONTENT': {
            const payload = message.payload as {
                playlistId: string;
                type: 'live' | 'movie' | 'series';
                form?: typeof XTREAM_CONTENT_AS_COLUMNS;
            };
            const capturePhase =
                createWorkerPerformancePhaseAdapter(performanceCapture);
            const rows = await getContent(
                db,
                payload.playlistId,
                payload.type,
                capturePhase
            );
            return payload.form === XTREAM_CONTENT_AS_COLUMNS
                ? xtreamContentToColumns(rows)
                : rows;
        }

        case 'DB_GET_GLOBAL_RECENTLY_ADDED': {
            const payload = message.payload as {
                kind?: 'all' | 'vod' | 'series';
                limit?: number;
                playlistType?:
                    'xtream' | 'stalker' | 'm3u-file' | 'm3u-text' | 'm3u-url';
                /** For the phone: the rule ticked or not, whatever the box. */
                frenchRule?: boolean;
            };
            if (
                typeof payload.frenchRule === 'boolean' &&
                (payload.kind === 'vod' || payload.kind === 'series')
            )
                return getPhoneRecentlyAdded(
                    db,
                    payload.kind,
                    payload.limit,
                    payload.frenchRule
                );
            return getGlobalRecentlyAdded(
                db,
                payload.kind,
                payload.limit,
                payload.playlistType
            );
        }

        case 'DB_SAVE_CONTENT': {
            const payload = message.payload as {
                playlistId: string;
                streams: Array<Record<string, unknown>>;
                type: 'live' | 'movie' | 'series';
                operationId?: string;
            };
            const capturePhase =
                createWorkerPerformancePhaseAdapter(performanceCapture);

            return executeTrackedOperation(
                {
                    requestId: message.requestId,
                    operation: DB_OPERATION_NAMES.SAVE_CONTENT,
                    operationId: payload.operationId,
                    playlistId: payload.playlistId,
                },
                async (controller) => {
                    controller.emitStarted({
                        phase: DB_OPERATION_PHASES.PREPARING_CONTENT,
                        current: 0,
                        total: payload.streams.length,
                    });

                    const result = await saveContent(
                        db,
                        payload.playlistId,
                        payload.streams,
                        payload.type,
                        controller.control,
                        capturePhase
                    );
                    // C145 d1: an id of the new catalog may name another
                    // title. Never a reason to fail the import itself.
                    if (payload.type !== 'live')
                        await Promise.resolve()
                            .then(() =>
                                forgetXtreamDetailAnswers(
                                    db,
                                    payload.playlistId,
                                    payload.type === 'movie' ? 'vod' : 'series'
                                )
                            )
                            .catch((error) =>
                                console.warn(
                                    'Kept Xtream sheets not forgotten:',
                                    error
                                )
                            );

                    controller.emitCompleted({
                        phase: DB_OPERATION_PHASES.SAVING_CONTENT,
                        current: result.count,
                        total: result.count,
                    });

                    return result;
                },
                preRegisteredState
            );
        }

        // Around an update another worker writes (`xtream-catalog-sync-apart.ts`).
        case 'DB_BEGIN_CATALOG_SYNC_APART': {
            const { playlistId, type, mark } = message.payload as {
                playlistId: string;
                type: 'live' | 'movie' | 'series';
                mark: string;
            };
            const apart = await canSyncCatalogApart(db, playlistId, type);
            if (apart) beginCatalogChangeApart(mark);
            return apart;
        }

        case 'DB_END_CATALOG_SYNC_APART':
            endCatalogChangeApart((message.payload as { mark: string }).mark);
            return true;

        case 'DB_SYNC_XTREAM_CATALOG':
        case 'DB_SYNC_XTREAM_CATALOG_APART': {
            const apart = message.operation === 'DB_SYNC_XTREAM_CATALOG_APART';
            const payload = message.payload as {
                playlistId: string;
                type: 'live' | 'movie' | 'series';
                /** The provider's two answers as they came, read here. */
                categories: unknown;
                streams: unknown;
                /** Hugo's « Appliquer quand même » (C221 c): a short list applies. */
                acceptShrunk?: boolean;
                operationId?: string;
            };
            // R5 (C207 b): the catalog updated by difference, cancellable
            // between its commits like an import. Only the main process asks
            // it, with the lists it downloaded: they never reach the renderer.
            return executeTrackedOperation(
                {
                    requestId: message.requestId,
                    operation: DB_OPERATION_NAMES.SYNC_XTREAM_CATALOG,
                    operationId: payload.operationId,
                    playlistId: payload.playlistId,
                },
                async (controller) => {
                    controller.emitStarted({
                        phase: DB_OPERATION_PHASES.PREPARING_CONTENT,
                        current: 0,
                        total: 0,
                    });
                    const result = await syncXtreamCatalogAnswers(
                        db,
                        payload.playlistId,
                        payload.type,
                        payload.categories,
                        payload.streams,
                        apart
                            ? besideTheClicks(controller.control)
                            : controller.control,
                        {
                            acceptShrunk: payload.acceptShrunk === true,
                            apart,
                        }
                    );
                    controller.emitCompleted({
                        phase: DB_OPERATION_PHASES.SAVING_CONTENT,
                        current: result.added + result.updated,
                        total: result.added + result.updated,
                    });
                    return result;
                },
                preRegisteredState
            );
        }

        case 'DB_CLEAR_XTREAM_IMPORT_CACHE': {
            const payload = message.payload as {
                playlistId: string;
                type: 'live' | 'movie' | 'series';
            };
            const capturePhase =
                createWorkerPerformancePhaseAdapter(performanceCapture);

            return clearXtreamImportCache(
                db,
                payload.playlistId,
                payload.type,
                capturePhase
            );
        }

        case 'DB_GET_CONTENT_BY_XTREAM_ID': {
            const payload = message.payload as {
                xtreamId: number;
                playlistId: string;
                contentType?: 'live' | 'movie' | 'series';
                identity?: ContentMetadataPatch;
                categoryId?: number;
            };
            return getContentByXtreamId(
                db,
                payload.xtreamId,
                payload.playlistId,
                payload.contentType,
                payload.identity,
                payload.categoryId
            );
        }

        case 'DB_GET_CONTENT_BY_XTREAM_IDS': {
            const payload = message.payload as {
                xtreamIds: number[];
                playlistId: string;
                contentType: 'live' | 'movie' | 'series';
            };
            return getContentByXtreamIds(
                db,
                payload.xtreamIds,
                payload.playlistId,
                payload.contentType
            );
        }

        case 'DB_SET_CONTENT_METADATA_IF_MISSING': {
            const payload = message.payload as {
                contentId: number;
                patch?: ContentMetadataPatch;
            };
            return setContentMetadataIfMissing(
                db,
                payload.contentId,
                payload.patch
            );
        }

        case 'DB_SEARCH_CONTENT': {
            const payload = message.payload as {
                playlistId: string;
                searchTerm: string;
                types: string[];
                excludeHidden?: boolean;
                nearly?: boolean;
            };
            const capturePhase =
                createWorkerPerformancePhaseAdapter(performanceCapture);
            return searchContent(
                db,
                payload.playlistId,
                payload.searchTerm,
                payload.types,
                payload.excludeHidden,
                capturePhase,
                payload.nearly
            );
        }

        // C335 c: each account write below may take back the titles a
        // deleted account of the same provider left (SQLite triggers).
        case 'DB_CREATE_PLAYLIST': {
            return withHeardFrenchTakenBack(
                db,
                createPlaylist(
                    db,
                    message.payload as {
                        id: string;
                        name: string;
                        serverUrl?: string;
                        username?: string;
                        password?: string;
                        macAddress?: string;
                        url?: string;
                        type: string;
                    }
                )
            );
        }

        case 'DB_UPSERT_APP_PLAYLIST': {
            const capturePhase: AppPlaylistUpsertPhaseCapture | undefined =
                performanceCapture
                    ? {
                          captureAsync: (phase, execute, metadata) =>
                              captureWorkerPerformancePhaseAsync(
                                  performanceCapture,
                                  phase,
                                  execute,
                                  metadata
                              ),
                          captureSync: (phase, execute, metadata) =>
                              captureWorkerPerformancePhase(
                                  performanceCapture,
                                  phase,
                                  execute,
                                  metadata
                              ),
                      }
                    : undefined;
            return withHeardFrenchTakenBack(
                db,
                upsertAppPlaylist(
                    db,
                    message.payload as Record<string, unknown>,
                    capturePhase
                )
            );
        }

        case 'DB_MIGRATE_APP_PLAYLISTS': {
            const payload = message.payload as {
                playlists: Record<string, unknown>[];
                key?: string;
            };
            return withHeardFrenchTakenBack(
                db,
                migrateAppPlaylists(db, payload.playlists, payload.key)
            );
        }

        case 'DB_UPSERT_APP_PLAYLISTS': {
            return withHeardFrenchTakenBack(
                db,
                upsertAppPlaylists(
                    db,
                    message.payload as Record<string, unknown>[]
                )
            );
        }

        case 'DB_GET_APP_PLAYLISTS':
            return placeholderPlaylists.visible(await getAppPlaylists(db));

        case 'DB_GET_APP_PLAYLIST_METAS':
            return placeholderPlaylists.visible(await getAppPlaylistMetas(db));

        case 'DB_GET_APP_PLAYLIST': {
            const payload = message.payload as {
                playlistId: string;
                asStored?: boolean;
            };
            const capturePhase: AppPlaylistGetPhaseCapture | undefined =
                performanceCapture
                    ? {
                          captureAsync: (phase, execute, metadata) =>
                              captureWorkerPerformancePhaseAsync(
                                  performanceCapture,
                                  phase,
                                  execute,
                                  metadata
                              ),
                          captureSync: (phase, execute, metadata) =>
                              captureWorkerPerformancePhase(
                                  performanceCapture,
                                  phase,
                                  execute,
                                  metadata
                              ),
                      }
                    : undefined;
            return payload.asStored
                ? getStoredAppPlaylist(db, payload.playlistId, capturePhase)
                : getAppPlaylist(db, payload.playlistId, capturePhase);
        }

        case 'DB_GET_APP_PLAYLIST_FAVORITE_CHANNELS': {
            const payload = message.payload as { playlistId: string };
            return getAppPlaylistFavoriteChannels(db, payload.playlistId);
        }

        case 'DB_GET_PLAYLIST': {
            const payload = message.payload as { playlistId: string };
            return getPlaylist(db, payload.playlistId);
        }

        case 'DB_SET_PLAYLIST_SERVER_TIMEZONE': {
            const payload = message.payload as {
                playlistId: string;
                connection: {
                    serverUrl: string;
                    username: string;
                    password: string;
                };
                serverTimezone: string;
            };
            return setPlaylistServerTimezone(
                db,
                payload.playlistId,
                payload.connection,
                payload.serverTimezone
            );
        }

        case 'DB_UPDATE_PLAYLIST': {
            const payload = message.payload as {
                playlistId: string;
                updates: {
                    name?: string;
                    username?: string;
                    password?: string;
                    serverUrl?: string;
                    lastUpdated?: string;
                };
            };
            return withHeardFrenchTakenBack(
                db,
                updatePlaylist(db, payload.playlistId, payload.updates)
            );
        }

        case 'DB_DELETE_PLAYLIST': {
            const payload = message.payload as {
                playlistId: string;
                operationId?: string;
            };
            const capturePhase =
                createWorkerPerformancePhaseAdapter(performanceCapture);

            return executeTrackedOperation(
                {
                    requestId: message.requestId,
                    operation: DB_OPERATION_NAMES.DELETE_PLAYLIST,
                    operationId: payload.operationId,
                    playlistId: payload.playlistId,
                },
                async (controller) => {
                    controller.emitStarted({
                        phase: DB_OPERATION_PHASES.DELETING_FAVORITES,
                        current: 0,
                    });

                    const result = await deletePlaylist(
                        db,
                        payload.playlistId,
                        controller.control,
                        capturePhase
                    );

                    controller.emitCompleted({
                        phase: DB_OPERATION_PHASES.DELETING_PLAYLIST,
                        current: 1,
                        total: 1,
                    });

                    return result;
                },
                preRegisteredState
            );
        }

        case 'DB_GET_APP_STATE': {
            const payload = message.payload as { key: string };
            return getAppState(db, payload.key);
        }

        // The main process's listening only (C142 a): no renderer channel.
        case 'DB_FRENCH_AUDIO_CANDIDATES':
            return getFrenchAudioCandidates(db);

        // Its batches of verdicts, one row per title (3R-ECOUTE-TOUT).
        case 'DB_WRITE_HEARD_FRENCH': {
            const payload = message.payload as {
                playlistId: string;
                entries: [string, HeardFrenchEntry][];
            };
            return writeFrenchAudioVerdicts(
                db,
                payload.playlistId,
                payload.entries
            );
        }

        // Idea 55, asked to a worker of its own (`moved-pictures.instance.ts`).
        case 'DB_PICTURE_SITES':
            return pictureSitesOfAccounts(db);

        // The phone's catalog, asked to a worker of its own
        // (`hosted-catalog-push.ts`): every row, each marked `fr`, as text.
        case 'DB_PHONE_CATALOG': {
            const payload = message.payload as {
                playlistId: string;
                type: 'live' | 'movie' | 'series';
            };
            return getPhoneCatalogText(db, payload.playlistId, payload.type);
        }

        // A Firebase read-back wrote titles heard: read again (3R-ECOUTE-TOUT).
        case 'DB_RELOAD_HEARD_FRENCH':
            reloadHeardFrenchOnNextRead();
            return true;

        // In a worker of its own (5-RELECTURE-TITRES-ECOUTES-F3).
        case 'DB_READ_BACK_HEARD':
            return readBackHeard(
                getWorkerSqlite(),
                message.payload as HeardReadBackRequest
            );

        // The main process's fill of the series list backdrops (C158 a).
        case 'DB_SERIES_BACKDROP_FILL_ACCOUNTS':
            return accountsNeedingSeriesBackdrops(db);

        case 'DB_FILL_SERIES_BACKDROPS': {
            const payload = message.payload as {
                playlistId: string;
                list: Uint8Array;
            };
            // Between two batches the other requests pass first.
            return fillSeriesBackdrops(db, payload.playlistId, payload.list, {
                checkpoint: pauseBetweenBatches,
            });
        }

        case 'DB_CHECK_XTREAM_CATALOG_CONNECTION': {
            const payload = message.payload as {
                condition: XtreamCatalogStateCondition;
            };
            return checkXtreamCatalogConnection(db, payload.condition);
        }

        case 'DB_SET_APP_STATE': {
            const payload = message.payload as {
                key: string;
                value: string;
                condition?: XtreamCatalogStateCondition;
            };
            return setAppState(
                db,
                payload.key,
                payload.value,
                payload.condition
            );
        }

        case 'DB_GET_TMDB_METADATA': {
            const payload = message.payload as {
                mediaType: 'movie' | 'tv';
                lookupKey: string;
                language: string;
            };
            return getTmdbMetadata(
                db,
                payload.mediaType,
                payload.lookupKey,
                payload.language
            );
        }

        case 'DB_SET_TMDB_METADATA': {
            const payload = message.payload as {
                entry: Parameters<typeof setTmdbMetadata>[1];
            };
            return setTmdbMetadata(db, payload.entry);
        }

        case 'DB_GET_TMDB_CACHE_STATS':
            return getTmdbCacheStats(db);

        // C145 d1: the Xtream sheets kept across restarts.
        case 'DB_GET_XTREAM_DETAIL_ANSWERS': {
            const payload = message.payload as { playlistId: string };
            return getXtreamDetailAnswers(db, payload.playlistId);
        }

        case 'DB_KEEP_XTREAM_DETAIL_ANSWER': {
            const payload = message.payload as {
                entry: Parameters<typeof keepXtreamDetailAnswer>[1];
            };
            return keepXtreamDetailAnswer(db, payload.entry);
        }

        case 'DB_CLEAR_TMDB_METADATA':
            // The searches' French names go with the rows (C144 a).
            forgetFrenchNames();
            return clearTmdbMetadata(db).finally(() =>
                readFrenchNamesAgain(db)
            );

        // The renderer's « FR » labels (Hugo, 20 Dec 2026 at 01:55).
        case 'DB_GET_HEARD_FRENCH_TITLES':
            return heardFrenchTitles();

        // The sound tracks the player lists (Hugo, 20 Dec 2026 at 01:25).
        case 'DB_NOTE_SOUND_TRACKS': {
            const payload = message.payload as { heard: SoundTracksOfTitle };
            return noteSoundTracks(db, payload.heard);
        }

        // Those read in their own files: no renderer channel either.
        case 'DB_SOUND_TRACKS_TO_READ': {
            const payload = message.payload as {
                limit: number;
                except: string[];
            };
            return soundTracksToRead(db, payload.limit, payload.except);
        }

        case 'DB_GET_TMDB_CARD_TITLES': {
            const payload = message.payload as { language: string };
            return getTmdbCardTitles(db, payload.language);
        }

        case 'DB_GET_TMDB_CARD_TITLE_CANDIDATES': {
            const payload = message.payload as {
                language: string;
                limit: number;
            };
            return getTmdbCardTitleCandidates(
                db,
                payload.language,
                payload.limit
            );
        }

        case 'DB_SET_TMDB_CARD_TITLES': {
            const payload = message.payload as {
                language: string;
                verdicts: TmdbCardTitleVerdict[];
            };
            return setTmdbCardTitles(db, payload.language, payload.verdicts);
        }

        case 'DB_GET_TMDB_CARD_POSTERS': {
            const payload = message.payload as {
                language: string;
                titles: TmdbCardTitleCandidate[];
            };
            return getTmdbCardPosters(db, payload.language, payload.titles);
        }

        // C204 d: the shown copies TMDB left without a name, for a choice saved.
        case 'DB_GET_TMDB_CARD_TITLES_UNNAMED': {
            const payload = message.payload as {
                language: string;
                type: TmdbCardTitleCandidate['type'];
            };
            return getTmdbCardTitlesUnnamed(db, payload.language, payload.type);
        }

        // C419 A: the unnamed copies of one TMDB match, for a sheet's name.
        case 'DB_GET_TMDB_CARD_TITLES_OF_MATCH': {
            const payload = message.payload as {
                language: string;
                type: TmdbCardTitleCandidate['type'];
                tmdbId: number;
            };
            return getTmdbCardTitlesOfMatch(
                db,
                payload.language,
                payload.type,
                payload.tmdbId
            );
        }

        // C204 d: the provider's TMDB posters of the titles « Automatique »
        // follows, so namesakes are parted as the pass parts them.
        case 'DB_GET_TMDB_CARD_PROVIDER_POSTERS': {
            const payload = message.payload as {
                type: TmdbCardTitleCandidate['type'];
                titles: string[];
            };
            return getTmdbCardProviderPosters(db, payload.type, payload.titles);
        }

        // C204 c: where the provider's sheet of a shown film is read (its
        // account, its number), for the main process, which reads the sheet.
        case 'DB_GET_TMDB_CARD_PROVIDER_SHEET': {
            const payload = message.payload as { title: string };
            return getTmdbCardSheetSource(db, payload.title);
        }

        case 'DB_MATCH_TITLES': {
            const payload = message.payload as { titles: string[] };
            return matchTitles(db, payload.titles);
        }

        case 'DB_FIND_TITLE_SOURCES': {
            const payload = message.payload as {
                request: FindTitleSourcesRequest;
            };
            return findTitleSources(db, payload.request);
        }

        // Idea 159: the new account's whole catalog is read, by slices; the
        // clicks asked meanwhile are answered in between.
        case 'DB_PREVIEW_ACCOUNT_TAKEOVER':
        case 'DB_APPLY_ACCOUNT_TAKEOVER': {
            const { from, to, choices } = message.payload as {
                from: string;
                to: string;
                choices?: AccountTakeoverChoice[];
            };
            const { control } = createOperationController({
                operation: message.operation,
                requestId: message.requestId,
            });
            return message.operation === 'DB_PREVIEW_ACCOUNT_TAKEOVER'
                ? previewAccountTakeover(db, from, to, control)
                : applyAccountTakeover(db, from, to, choices ?? [], control);
        }

        case 'DB_GET_VOD_SOURCE_PIN': {
            const payload = message.payload as { matchKeys: string[] };
            return getVodSourcePin(db, payload.matchKeys);
        }

        case 'DB_CLEAR_VOD_SOURCE_PINS_FOR_PLAYLIST': {
            const payload = message.payload as { playlistId: string };
            return clearVodSourcePinsForPlaylist(db, payload.playlistId);
        }

        case 'DB_LIST_VOD_SOURCE_PINS': {
            const payload = message.payload as { playlistId: string };
            return listVodSourcePinsForPlaylist(db, payload.playlistId);
        }

        case 'DB_SET_VOD_SOURCE_PIN': {
            const payload = message.payload as {
                pin: VodSourcePin;
                retireKeys?: string[];
                aliasKeys?: string[];
            };
            return setVodSourcePin(
                db,
                payload.pin,
                payload.retireKeys ?? [],
                payload.aliasKeys ?? []
            );
        }

        case 'DB_REPLACE_VOD_SOURCE_PINS': {
            const payload = message.payload as {
                playlistId: string;
                pins: VodSourcePin[];
            };
            return replaceVodSourcePinsForPlaylist(
                db,
                payload.playlistId,
                payload.pins ?? []
            );
        }

        case 'DB_CLEAR_VOD_SOURCE_PIN': {
            const payload = message.payload as { matchKeys: string[] };
            return clearVodSourcePin(db, payload.matchKeys);
        }

        case 'DB_DELETE_ALL_PLAYLISTS': {
            const payload = message.payload as { operationId?: string };

            return executeTrackedOperation(
                {
                    requestId: message.requestId,
                    operation: DB_OPERATION_NAMES.DELETE_ALL_PLAYLISTS,
                    operationId: payload.operationId,
                    cancellable: false,
                },
                async (controller) => {
                    controller.emitStarted({
                        phase: DB_OPERATION_PHASES.DELETING_FAVORITES,
                        current: 0,
                        total: 7,
                    });

                    const result = await deleteAllPlaylists(
                        db,
                        controller.control
                    );

                    controller.emitCompleted({
                        phase: DB_OPERATION_PHASES.DELETING_PLAYLISTS,
                        current: 7,
                        total: 7,
                    });

                    return result;
                }
            );
        }

        case 'DB_DELETE_XTREAM_CONTENT': {
            const payload = message.payload as {
                playlistId: string;
                operationId?: string;
                contentTypes?: XtreamContentType[];
            };
            const capturePhase =
                createWorkerPerformancePhaseAdapter(performanceCapture);

            return executeTrackedOperation(
                {
                    requestId: message.requestId,
                    operation: DB_OPERATION_NAMES.DELETE_XTREAM_CONTENT,
                    operationId: payload.operationId,
                    playlistId: payload.playlistId,
                },
                async (controller) => {
                    controller.emitStarted({
                        phase: DB_OPERATION_PHASES.COLLECTING_USER_DATA,
                        current: 0,
                    });

                    const result = await deleteXtreamContent(
                        db,
                        payload.playlistId,
                        controller.control,
                        capturePhase,
                        payload.contentTypes
                    );

                    controller.emitCompleted({
                        phase: DB_OPERATION_PHASES.DELETING_CATEGORIES,
                    });

                    return result;
                },
                preRegisteredState
            );
        }

        case 'DB_RESTORE_XTREAM_USER_DATA': {
            const payload = message.payload as {
                playlistId: string;
                favorites: XtreamBackupFavoriteItem[];
                recentlyViewed: XtreamBackupRecentlyViewedItem[];
                operationId?: string;
            };

            return executeTrackedOperation(
                {
                    requestId: message.requestId,
                    operation: DB_OPERATION_NAMES.RESTORE_XTREAM_USER_DATA,
                    operationId: payload.operationId,
                    playlistId: payload.playlistId,
                },
                async (controller) => {
                    const totalItems =
                        payload.favorites.length +
                        payload.recentlyViewed.length;
                    controller.emitStarted({
                        phase: DB_OPERATION_PHASES.RESTORING_FAVORITES,
                        current: 0,
                        total: totalItems,
                    });

                    const result = await restoreXtreamUserData(
                        db,
                        payload.playlistId,
                        payload.favorites,
                        payload.recentlyViewed,
                        controller.control
                    );

                    controller.emitCompleted({
                        phase: DB_OPERATION_PHASES.RESTORING_RECENTLY_VIEWED,
                        current: totalItems,
                        total: totalItems,
                    });

                    return result;
                },
                preRegisteredState
            );
        }

        case 'DB_RESTORE_XTREAM_FAVORITES': {
            const { playlistId, favorites, restoreId } = message.payload as {
                playlistId: string;
                favorites: XtreamBackupFavoriteItem[];
                restoreId?: string;
            };
            return restoreXtreamFavorites(
                db,
                playlistId,
                favorites,
                undefined,
                restoreId
            );
        }
        case 'DB_ADD_FAVORITE': {
            const payload = message.payload as {
                contentId: number;
                playlistId: string;
                backdropUrl?: string;
            };
            return addFavorite(db, payload.contentId, payload.playlistId, {
                backdropUrl: payload.backdropUrl,
            });
        }

        case 'DB_REMOVE_FAVORITE': {
            const payload = message.payload as {
                contentId: XtreamFavoriteRemovalRef;
                playlistId: string;
            };
            return removeFavorite(db, payload.contentId, payload.playlistId);
        }

        case 'DB_IS_FAVORITE': {
            const payload = message.payload as {
                contentId: number;
                playlistId: string;
            };
            return isFavorite(db, payload.contentId, payload.playlistId);
        }

        case 'DB_GET_FAVORITES_FOR_BACKUP': {
            const { playlistId } = message.payload as { playlistId: string };
            return getFavoritesForBackup(db, playlistId);
        }
        case 'DB_GET_FAVORITES': {
            const payload = message.payload as { playlistId: string };
            return getFavorites(db, payload.playlistId);
        }

        case 'DB_GET_ALL_GLOBAL_FAVORITES':
            return getAllGlobalFavorites(db);

        case 'DB_REORDER_GLOBAL_FAVORITES': {
            const payload = message.payload as {
                updates: ElectronBridgeFavoriteReorderUpdate[];
            };
            return reorderGlobalFavorites(db, payload.updates);
        }

        case 'DB_GET_RECENTLY_VIEWED':
            return getRecentlyViewed(db);

        case 'DB_CLEAR_RECENTLY_VIEWED':
            return clearRecentlyViewed(db);

        case 'DB_GET_RECENT_ITEMS': {
            const payload = message.payload as {
                playlistId: string;
                all?: boolean;
            };
            return getRecentItems(db, payload.playlistId, payload.all === true);
        }

        case 'DB_ADD_RECENT_ITEM': {
            const payload = message.payload as {
                contentId: number;
                playlistId: string;
                backdropUrl?: string;
                viewedAt?: string;
            };
            return addRecentItem(db, payload.contentId, payload.playlistId, {
                backdropUrl: payload.backdropUrl,
                viewedAt: payload.viewedAt,
            });
        }

        case 'DB_CLEAR_PLAYLIST_RECENT_ITEMS': {
            const payload = message.payload as { playlistId: string };
            return clearPlaylistRecentItems(db, payload.playlistId);
        }

        case 'DB_REMOVE_RECENT_ITEM': {
            const payload = message.payload as {
                contentId: number;
                playlistId: string;
            };
            return removeRecentItem(db, payload.contentId, payload.playlistId);
        }

        case 'DB_REMOVE_RECENT_ITEMS_BATCH': {
            const payload = message.payload as {
                items: { contentId: number; playlistId: string }[];
            };
            return removeRecentItemsBatch(db, payload.items);
        }

        case 'DB_SAVE_PLAYBACK_POSITION': {
            const payload = message.payload as {
                playlistId: string;
                data: {
                    contentXtreamId: number;
                    contentType: 'vod' | 'episode';
                    seriesXtreamId?: number;
                    seasonNumber?: number;
                    episodeNumber?: number;
                    positionSeconds: number;
                    durationSeconds?: number;
                    audioCodec?: string | null;
                    playlistType?:
                        | 'xtream'
                        | 'stalker'
                        | 'm3u-file'
                        | 'm3u-text'
                        | 'm3u-url';
                };
            };
            return savePlaybackPosition(db, payload.playlistId, payload.data);
        }

        case 'DB_GET_PLAYBACK_POSITION': {
            const payload = message.payload as {
                playlistId: string;
                contentXtreamId: number;
                contentType: 'vod' | 'episode';
            };
            return getPlaybackPosition(
                db,
                payload.playlistId,
                payload.contentXtreamId,
                payload.contentType
            );
        }

        case 'DB_GET_SERIES_PLAYBACK_POSITIONS': {
            const payload = message.payload as {
                playlistId: string;
                seriesXtreamId: number;
            };
            return getSeriesPlaybackPositions(
                db,
                payload.playlistId,
                payload.seriesXtreamId
            );
        }

        case 'DB_GET_RECENT_PLAYBACK_POSITIONS': {
            const payload = message.payload as {
                playlistId: string;
                limit?: number;
            };
            return getRecentPlaybackPositions(
                db,
                payload.playlistId,
                payload.limit
            );
        }

        case 'DB_GET_ALL_PLAYBACK_POSITIONS': {
            const payload = message.payload as { playlistId: string };
            return getAllPlaybackPositions(db, payload.playlistId);
        }

        case 'DB_REPLACE_ALL_PLAYBACK_POSITIONS': {
            const payload = message.payload as {
                playlistId: string;
                items: Parameters<typeof replaceAllPlaybackPositions>[2];
            };
            return replaceAllPlaybackPositions(
                db,
                payload.playlistId,
                payload.items
            );
        }

        case 'DB_CLEAR_PLAYBACK_POSITION': {
            const payload = message.payload as {
                playlistId: string;
                contentXtreamId: number;
                contentType: 'vod' | 'episode';
            };
            return clearPlaybackPosition(
                db,
                payload.playlistId,
                payload.contentXtreamId,
                payload.contentType
            );
        }

        case 'DB_SAVE_PLAYBACK_POSITIONS_BATCH': {
            const payload = message.payload as {
                playlistId: string;
                items: {
                    contentXtreamId: number;
                    contentType: 'vod' | 'episode';
                    seriesXtreamId?: number;
                    seasonNumber?: number;
                    episodeNumber?: number;
                    positionSeconds: number;
                    durationSeconds?: number;
                    audioCodec?: string | null;
                    playlistType?:
                        | 'xtream'
                        | 'stalker'
                        | 'm3u-file'
                        | 'm3u-text'
                        | 'm3u-url';
                }[];
            };
            return savePlaybackPositionsBatch(
                db,
                payload.playlistId,
                payload.items
            );
        }

        case 'DB_CLEAR_PLAYBACK_POSITIONS_BATCH': {
            const payload = message.payload as {
                playlistId: string;
                items: {
                    contentXtreamId: number;
                    contentType: 'vod' | 'episode';
                }[];
            };
            return clearPlaybackPositionsBatch(
                db,
                payload.playlistId,
                payload.items
            );
        }
    }
}

parentPort.on('message', async (message: DbWorkerIncomingMessage) => {
    if (isDatabaseWorkerPostGcHeapRequest(message)) {
        handleDatabaseWorkerPostGcHeapRequest(
            message,
            activePerformanceCaptures.size === 0
        );
        return;
    }

    if (message.type === 'french-content-only') {
        setFrenchContentOnlyFilter(message.active === true);
        noteCatalogChange();
        return;
    }

    if (message.type === 'cancel') {
        const activeOperation = activeOperations.get(message.operationId);
        if (activeOperation) {
            activeOperation.cancelled = true;
            if (activeOperation.performanceRequestId !== undefined) {
                publishDatabaseWorkerCancelReceipt(
                    message.operationId,
                    activeOperation.performanceRequestId,
                    postMessage
                );
            }
        }
        return;
    }

    if (isDatabaseCheckOperation(message.operation)) {
        // 4-24 c: answered before executeRequest, which opens the worker's
        // own connection — the base is checked, maybe swapped, unopened.
        noteCatalogChange();
        try {
            postMessage({
                type: 'response',
                requestId: message.requestId,
                success: true,
                result: runDatabaseCheckOperation(message.operation),
            });
        } catch (error) {
            postMessage({
                type: 'response',
                requestId: message.requestId,
                success: false,
                error: serializeError(error),
            });
        }
        return;
    }

    const preRegisteredOperation = preRegisterCancellableOperation(message);
    let performanceCapture: WorkerPerformanceCapture | null = null;
    const execution = await (async () => {
        try {
            performanceCapture = startWorkerPerformanceCapture({
                requestId: message.requestId,
            });
            if (performanceCapture && preRegisteredOperation) {
                preRegisteredOperation.state.performanceRequestId =
                    message.requestId;
            }
            registerDatabaseWorkerPerformanceCapture(
                activePerformanceCaptures,
                performanceCapture
            );
            await armWorkerPerformanceCapture(performanceCapture);
            return await executeWithWorkerPerformanceCapture(
                performanceCapture,
                () =>
                    trackCatalogRevision(message.operation, () =>
                        executeRequest(
                            message,
                            preRegisteredOperation?.state,
                            performanceCapture
                        )
                    )
            );
        } finally {
            releaseDatabaseWorkerPerformanceCapture(
                activePerformanceCaptures,
                performanceCapture
            );
            releasePreRegisteredOperation(preRegisteredOperation);
        }
    })();

    if (execution.success) {
        postMessage(
            {
                type: 'response',
                requestId: message.requestId,
                success: true,
                result: execution.result,
                performance: stampWorkerPerformanceResponsePostedEpoch(
                    performanceCapture,
                    execution.performance
                ),
            },
            message.operation === 'DB_PHONE_CATALOG'
                ? handedOver(execution.result as PhoneCatalogText)
                : undefined
        );
    } else {
        console.error(
            loggerLabel,
            `Error handling ${message.operation}:`,
            execution.error
        );
        postMessage({
            type: 'response',
            requestId: message.requestId,
            success: false,
            error: serializeError(execution.error),
            performance: stampWorkerPerformanceResponsePostedEpoch(
                performanceCapture,
                execution.performance
            ),
        });
    }
});

process.on('exit', () => {
    closeWorkerDatabase();
});

postMessage({ type: 'ready' });
