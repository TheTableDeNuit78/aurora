import { computed, inject } from '@angular/core';
import {
    patchState,
    signalStoreFeature,
    withComputed,
    withHooks,
    withMethods,
    withState,
} from '@ngrx/signals';
import {
    normalizeXtreamContentTypes,
    XtreamContentType,
    XtreamCategory,
    XtreamLiveStream,
    XtreamSerieItem,
    XtreamVodStream,
} from '@iptvnator/shared/interfaces';
import {
    measureRendererPerformancePhase,
    RENDERER_PERFORMANCE_PHASE,
} from '@iptvnator/shared/logging';
import { createLogger } from '@iptvnator/portal/shared/util/logger';
import {
    DataService,
    DatabaseService,
    DbOperationEvent,
    isDbAbortError,
    resetHostConnectivityGuard,
    SourceActivityService,
    RuntimeCapabilitiesService,
    XtreamPendingRestoreService,
    XtreamImportStatus,
} from '@iptvnator/services';
import {
    DbCategoryType,
    XTREAM_DATA_SOURCE,
    XtreamCategoryFromDb,
} from '../../data-sources/xtream-data-source.interface';
import { ASKED_MS } from '../../data-sources/catalog-read-ahead';
import { workOutRowsAhead } from '../../data-sources/catalog-rows-ahead';
import {
    XtreamApiService,
    XtreamCredentials,
} from '../../services/xtream-api.service';
import {
    ContentType,
    PortalStatusType,
    XtreamCachedContentScope,
    XtreamContentInitBlockReason,
    XtreamContentLoadState,
    XtreamContentLoadStateByType,
} from '../../xtream-state';
import { readChannelNamesAhead } from '../../streaming-platforms.util';
import { lacksAlsoInFrenchCategory } from './also-in-french-after-import';
import {
    askCatalogAfterReturn,
    wholeListsWait,
} from './ask-catalog-after-return';
import { keepUnchangedRows } from './keep-unchanged-rows.util';
import { readWithOneRetry } from './xtream-read-with-one-retry';

/** The log line of a failed `reloadCachedContent` read, per type. */
const STREAM_RELOAD_ERRORS: Record<ContentType, string> = {
    live: 'Error reloading live streams',
    vod: 'Error reloading VOD streams',
    series: 'Error reloading series',
};

/** The phone's search groups, top to bottom (`orderedForPhone`). */
const SEARCH_GROUPS: readonly ContentType[] = ['vod', 'series', 'live'];

const cancelledPlaylistInitializationLockKey = (playlistId: string): string =>
    `xtream-init-cancelled:${playlistId}`;

const hasCancelledPlaylistInitializationLock = (
    playlistId: string
): boolean => {
    try {
        return (
            localStorage.getItem(
                cancelledPlaylistInitializationLockKey(playlistId)
            ) === 'true'
        );
    } catch {
        return false;
    }
};

const setCancelledPlaylistInitializationLock = (playlistId: string): void => {
    try {
        localStorage.setItem(
            cancelledPlaylistInitializationLockKey(playlistId),
            'true'
        );
    } catch {
        // Ignore storage write failures; runtime state still carries the block.
    }
};

const clearCancelledPlaylistInitializationLock = (playlistId: string): void => {
    try {
        localStorage.removeItem(
            cancelledPlaylistInitializationLockKey(playlistId)
        );
    } catch {
        // Ignore storage write failures; retry still clears the in-memory block.
    }
};

/**
 * Content state for managing categories and streams
 */
export interface ContentState {
    liveCategories: (XtreamCategory | XtreamCategoryFromDb)[];
    vodCategories: (XtreamCategory | XtreamCategoryFromDb)[];
    vodCategoriesPlaylistId: string | null;
    serialCategories: (XtreamCategory | XtreamCategoryFromDb)[];
    liveStreams: XtreamLiveStream[];
    vodStreams: XtreamVodStream[];
    vodStreamsPlaylistId: string | null;
    serialStreams: XtreamSerieItem[];
    /**
     * The playlist `serialStreams` belong to, as `vodStreamsPlaylistId`: a
     * series sheet draws its head from its catalog row only when it is the
     * open playlist's (C141 a).
     */
    serialStreamsPlaylistId: string | null;
    isLoadingCategories: boolean;
    isLoadingContent: boolean;
    isImporting: boolean;
    /**
     * The running load is the account's first: none of its enabled catalogs
     * ever finished an import. Only that one covers the app with the loading
     * screen; any other leaves its pages free (idea 111).
     */
    isFirstImport: boolean;
    contentLoadStateByType: XtreamContentLoadStateByType;
    isCancellingImport: boolean;
    importCount: number;
    importPhase: string | null;
    itemsToImport: number;
    activeImportContentType: ContentType | null;
    activeImportCurrentCount: number;
    activeImportTotalCount: number;
    activeImportSessionId: string | null;
    activeImportOperationIds: string[];
    isContentInitialized: boolean;
    isPendingRestoreBlocked: boolean;
    contentInitBlockReason: XtreamContentInitBlockReason | null;
}

/**
 * Initial content state
 */
const initialContentLoadStateByType: XtreamContentLoadStateByType = {
    live: 'idle',
    vod: 'idle',
    series: 'idle',
};

const initialContentState: ContentState = {
    liveCategories: [],
    vodCategories: [],
    vodCategoriesPlaylistId: null,
    serialCategories: [],
    liveStreams: [],
    vodStreams: [],
    vodStreamsPlaylistId: null,
    serialStreams: [],
    serialStreamsPlaylistId: null,
    isLoadingCategories: false,
    isLoadingContent: false,
    isImporting: false,
    isFirstImport: false,
    contentLoadStateByType: { ...initialContentLoadStateByType },
    isCancellingImport: false,
    importCount: 0,
    importPhase: null,
    itemsToImport: 0,
    activeImportContentType: null,
    activeImportCurrentCount: 0,
    activeImportTotalCount: 0,
    activeImportSessionId: null,
    activeImportOperationIds: [],
    isContentInitialized: false,
    isPendingRestoreBlocked: false,
    contentInitBlockReason: null,
};

/**
 * Content feature store for managing Xtream categories and streams.
 * Handles:
 * - Fetching categories (live, vod, series)
 * - Fetching content/streams (live, movies, series)
 * - Import progress tracking
 */
export function withContent() {
    const logger = createLogger('withContent');
    type ParentPortalStoreLike = {
        currentPlaylist?: () =>
            | (XtreamCredentials & {
                  id?: string;
                  xtreamContentTypes?: XtreamContentType[];
              })
            | null;
        playlistId?: () => string | null;
        portalStatus?: () => PortalStatusType;
        checkPortalStatus?: () => Promise<PortalStatusType>;
    };

    return signalStoreFeature(
        withState<ContentState>(initialContentState),

        withComputed((store) => ({
            /**
             * Current import phase label key source
             */
            currentImportPhase: computed(() => store.importPhase()),

            /**
             * Content cannot load (or a restore is still pending), so the
             * content gate shows an error view instead of the route.
             */
            isContentBlocked: computed(
                () =>
                    !!store.contentInitBlockReason() ||
                    store.isPendingRestoreBlocked()
            ),
        })),

        withMethods((store) => {
            const dataSource = inject(XTREAM_DATA_SOURCE);
            const runtime = inject(RuntimeCapabilitiesService);
            const usesSqlite = runtime.supportsXtreamSqliteDataSource;
            const isEnabled = (type: ContentType): boolean =>
                !usesSqlite ||
                normalizeXtreamContentTypes(
                    getPortalStore().currentPlaylist?.()?.xtreamContentTypes
                ).includes(type === 'vod' ? 'movie' : type);
            /**
             * A reload was requested (category visibility changed) while the
             * initial hydration was still publishing rows it read before
             * the change: those publications are withheld and the reload
             * runs once the hydration has settled.
             */
            let reloadAfterInitialization = false;
            /** The publish guard of the LATEST deferred request (see below). */
            let deferredPublishGuard: () => boolean = () => true;
            const runDeferredReload = async (): Promise<void> => {
                if (!reloadAfterInitialization) {
                    return;
                }
                reloadAfterInitialization = false;
                // The requester's guard travels with the deferred reload.
                const shouldPublish = deferredPublishGuard;
                deferredPublishGuard = () => true;
                await methods.reloadCategories(shouldPublish);
                await methods.reloadCachedContent(shouldPublish);
            };
            const dataService = inject(DataService);
            const databaseService = inject(DatabaseService);
            const pendingRestoreService = inject(XtreamPendingRestoreService);
            const sourceActivity = inject(SourceActivityService);
            const xtreamApiService = inject(XtreamApiService);
            const importTypes: ContentType[] = ['live', 'vod', 'series'];
            let activeInitializationPromise: Promise<void> | null = null;
            let activeImportAbortController: AbortController | null = null;
            // 3R-HORS-LIGNE-RETOUR-AUTRE-PAGE-F1 (fenêtre 1, 14 Dec 2026): the
            // types the last initialization had loaded before it failed, for
            // its playlist. Its retry keeps them (their rows and their 'ready'
            // state) and asks the provider for the others only.
            let typesLoadedBeforeFailure: {
                playlistId: string;
                types: ReadonlySet<ContentType>;
            } | null = null;
            // Types that actually contacted the provider (or saved remote
            // data) in the current initialization. Cancellation cleanup must
            // only clear these: a type served entirely from the local cache
            // has nothing partial to clean up, and clearing it would throw
            // away a healthy catalog and force a full redownload.
            const sessionRemoteWorkTypes = new Set<ContentType>();
            let cachedHydrationGeneration = 0;
            // Saved catalogs read ahead by `prefetchWarmContent` while the
            // route waits for the provider status. Each read is taken once,
            // by the path chosen after that status, then dropped.
            let warmContentPrefetch: {
                playlistId: string;
                reads: Map<
                    ContentType,
                    ReturnType<typeof dataSource.getCachedContent>
                >;
                /**
                 * Shown as soon as read, in this order: the open page's own
                 * type; the search's, without a database, its three groups.
                 */
                pages: readonly {
                    type: ContentType;
                    categories: ReturnType<
                        typeof dataSource.getCachedCategories
                    >;
                }[];
                /**
                 * The import statuses these reads rely on, asked beside
                 * them. The initialization that follows takes them once,
                 * answered or not, instead of asking the database the same
                 * three questions again.
                 */
                statuses: ReturnType<typeof readCatalogStatuses> | null;
            } | null = null;
            // The import statuses asked as the pointer reached a tab of an
            // account not open yet: its click takes them once, for a moment.
            let statusesAsked: {
                readonly playlistId: string;
                readonly at: number;
                readonly byType: ReadonlyMap<ContentType, XtreamImportStatus>;
            } | null = null;
            // 5-FILMS-F3 (fenêtre 3, 22 Dec 2026): the types
            // `publishWarmContent` showed before the provider answered. The
            // initialization that follows neither reads nor shows them again.
            let shownWarm: {
                playlistId: string;
                types: ReadonlySet<ContentType>;
            } | null = null;
            // DEFAUT-TEL-LISTE-DU-PC-JAMAIS-REPRISE-F3 (24 Dec 2026): the page
            // open, told by the route (`setOpenScope`). `withSelection` joins
            // the store after this feature, which never sees its type: read
            // here it was always undefined, and a retry took the three lists.
            let openScope: XtreamCachedContentScope | null = null;
            // The lists a read of several found nowhere: not « ready », or
            // their page stays empty once they come, nor read at each page.
            const missingLists = new Set<ContentType>();
            const takeWarmContentRead = (
                playlistId: string,
                type: ContentType
            ): ReturnType<typeof dataSource.getCachedContent> | undefined => {
                if (warmContentPrefetch?.playlistId !== playlistId) {
                    return undefined;
                }
                const read = warmContentPrefetch.reads.get(type);
                warmContentPrefetch.reads.delete(type);
                return read;
            };
            // Good for one path only: a retry asks the database again, and so
            // does a source whose refresh emptied its catalog meanwhile.
            const takeWarmCatalogStatuses = (
                playlistId: string
            ): ReturnType<typeof readCatalogStatuses> | null => {
                if (warmContentPrefetch?.playlistId !== playlistId) {
                    return null;
                }
                const { statuses } = warmContentPrefetch;
                warmContentPrefetch.statuses = null;
                return sourceActivity.hadCatalog(playlistId) ? null : statuses;
            };
            const activeCachedHydrationPromises = new Map<
                string,
                Promise<void>
            >();

            // A reload publishes only while its playlist is still the open
            // one: the store is shared, and rows read for playlist A must
            // not land in it after the user switched to playlist B.
            const publishWhileCurrent =
                (playlistId: string, shouldPublish: () => boolean) =>
                (): boolean =>
                    getPortalStore().playlistId?.() === playlistId &&
                    shouldPublish();

            const getCachedHydrationKey = (
                playlistId: string,
                scope?: XtreamCachedContentScope | null
            ): string => `${playlistId}:${scope ?? 'all'}`;

            const toDbCategoryType = (type: ContentType): DbCategoryType => {
                switch (type) {
                    case 'live':
                        return 'live';
                    case 'vod':
                        return 'movies';
                    case 'series':
                        return 'series';
                }
            };

            const toCategoryType = (
                type: ContentType
            ): 'live' | 'vod' | 'series' => type;

            const toStreamType = (
                type: ContentType
            ): 'live' | 'movie' | 'series' => {
                return type === 'vod' ? 'movie' : type;
            };

            const getTypesForCacheScope = (
                scope?: XtreamCachedContentScope | null
            ): ContentType[] => {
                switch (scope) {
                    case 'live':
                    case 'vod':
                    case 'series':
                        return isEnabled(scope) ? [scope] : [];
                    case 'search':
                    default:
                        return importTypes.filter(isEnabled);
                }
            };

            /**
             * What `prefetchWarmContent` reads while the provider answers:
             * the scope's own catalog first (the cached hydration takes only
             * that one), then the catalogs the initialization publishes before
             * it (live, vod, series). Films waited 32-74 ms after the status
             * for the live read, Séries for the live and vod reads (fenêtre 1,
             * 27 nov. 2026).
             */
            const getTypesReadAheadForScope = (
                scope?: XtreamCachedContentScope | null
            ): ContentType[] => {
                const own = getTypesForCacheScope(scope);
                if (own.length !== 1) return own;
                const publishedBefore = importTypes
                    .slice(0, importTypes.indexOf(own[0]))
                    .filter(isEnabled);
                return [...own, ...publishedBefore];
            };

            const asCachedContent = <T>(content: unknown): T[] =>
                content as T[];

            const hasPendingRestoreOrReadFailure = (
                playlistId: string
            ): boolean => {
                try {
                    return (
                        pendingRestoreService.getOrThrow(playlistId) !== null
                    );
                } catch {
                    return true;
                }
            };

            const markContentScopeLoading = (
                scope?: XtreamCachedContentScope | null,
                options?: { preserveInitialized?: boolean }
            ): void => {
                const types = getTypesForCacheScope(scope);

                patchState(store, (state) => {
                    const nextLoadStates = {
                        ...state.contentLoadStateByType,
                    };

                    for (const type of types) {
                        nextLoadStates[type] = 'loading';
                    }

                    return {
                        isLoadingCategories: types.length > 0,
                        isLoadingContent: types.length > 0,
                        isImporting: false,
                        isContentInitialized: options?.preserveInitialized
                            ? state.isContentInitialized
                            : false,
                        contentInitBlockReason: null,
                        contentLoadStateByType: nextLoadStates,
                    };
                });
            };

            const updateContentTypeLoadState = (
                type: ContentType,
                loadState: XtreamContentLoadState
            ): void => {
                patchState(store, (state) => ({
                    contentLoadStateByType: {
                        ...state.contentLoadStateByType,
                        [type]: loadState,
                    },
                }));
            };

            const setActiveImportProgress = (
                type: ContentType | null,
                current = 0,
                total = 0
            ): void => {
                patchState(store, {
                    activeImportContentType: type,
                    activeImportCurrentCount: current,
                    activeImportTotalCount: total,
                });
            };

            const resolveInitBlockReason = (
                portalStatus: PortalStatusType | null | undefined
            ): XtreamContentInitBlockReason | null => {
                switch (portalStatus) {
                    case 'expired':
                    case 'inactive':
                    case 'unavailable':
                        return portalStatus;
                    default:
                        return null;
                }
            };

            const getPortalStore = (): ParentPortalStoreLike =>
                store as ParentPortalStoreLike;

            const createImportAbortError = (): Error => {
                const error = new Error('Xtream import cancelled');
                error.name = 'AbortError';
                return error;
            };

            const throwIfImportCancelled = (
                expectedImportSessionId?: string | null
            ): void => {
                if (
                    store.contentInitBlockReason() === 'cancelled' ||
                    (expectedImportSessionId != null &&
                        store.activeImportSessionId() !==
                            expectedImportSessionId)
                ) {
                    throw createImportAbortError();
                }
            };

            /**
             * Helper to get credentials from parent store
             * This will be provided by the parent store's currentPlaylist
             */
            const getCredentialsFromStore = (): {
                playlistId: string;
                credentials: XtreamCredentials;
            } | null => {
                // Access parent store state (currentPlaylist is from withPortal)
                const storeAny = getPortalStore();
                const playlist = storeAny.currentPlaylist?.();
                const playlistId = storeAny.playlistId?.();

                // An account being deleted fetches and imports nothing more:
                // its catalog is about to go (3B-SUPPR-COMPTE-BLOQUE).
                if (
                    !playlist ||
                    !playlistId ||
                    sourceActivity.isLeaving(playlistId)
                ) {
                    return null;
                }

                return {
                    playlistId,
                    credentials: {
                        allowedOutputFormats: playlist.allowedOutputFormats,
                        serverUrl: playlist.serverUrl,
                        username: playlist.username,
                        password: playlist.password,
                        userAgent: playlist.userAgent?.trim() || undefined,
                    },
                };
            };

            const hasCachedContentForType = async (
                playlistId: string,
                type: ContentType
            ): Promise<boolean> => {
                const [hasCategories, hasContent] = await Promise.all([
                    dataSource.hasCategories(
                        playlistId,
                        toDbCategoryType(type)
                    ),
                    dataSource.hasContent(playlistId, toStreamType(type)),
                ]);

                return hasCategories && hasContent;
            };

            /**
             * 5-TEL-PREMIERS-FILMS-2-A-7-S-F7: without a database, the lists
             * this device keeps whole (the phone app's, 3.39). Films waited
             * for the three of them, read side by side: 2.0 and 7.4 s to its
             * posters on the two simulated phones, with as many titles as
             * Hugo's account. The open page's own is read first, alone, while
             * the provider answers; the search's one after the other, from its
             * first group to its last. One not on hand is not read ahead.
             */
            const readListsOnHandAhead = async (
                playlistId: string,
                scopeTypes: readonly ContentType[]
            ): Promise<void> => {
                const reads = new Map<
                    ContentType,
                    ReturnType<typeof dataSource.getCachedContent>
                >();
                let before: Promise<unknown> = Promise.resolve();
                const opened = SEARCH_GROUPS.filter((type) =>
                    scopeTypes.includes(type)
                ).map((type) => {
                    const onHand = before
                        .then(() => hasCachedContentForType(playlistId, type))
                        .catch(() => false)
                        .then((has) => {
                            if (!has) reads.delete(type);
                            return has;
                        });
                    before = onHand;
                    const content = onHand.then((has) =>
                        has
                            ? dataSource.getCachedContent(
                                  playlistId,
                                  toStreamType(type)
                              )
                            : []
                    );
                    const categories = onHand.then((has) =>
                        has
                            ? dataSource.getCachedCategories(
                                  playlistId,
                                  toCategoryType(type)
                              )
                            : []
                    );
                    // A failure nobody took is dropped, never unhandled.
                    content.catch(() => undefined);
                    categories.catch(() => undefined);
                    reads.set(type, content);
                    return { type, onHand, categories };
                });
                warmContentPrefetch = {
                    playlistId,
                    reads,
                    pages: opened,
                    statuses: null,
                };
                await opened[0].onHand;
            };

            /**
             * Whether a load nobody asked for is to wait (4.74): one list at
             * least would come whole from the provider. Those on hand show at
             * once, on any network.
             */
            const loadWaits = async (playlistId: string): Promise<boolean> => {
                if (!wholeListsWait()) return false;
                for (const type of importTypes) {
                    if (
                        isEnabled(type) &&
                        store.contentLoadStateByType()[type] !== 'ready' &&
                        !(await hasCachedContentForType(playlistId, type))
                    ) {
                        return true;
                    }
                }
                return false;
            };

            const hasCachedContentForScope = async (
                playlistId: string,
                scope?: XtreamCachedContentScope | null
            ): Promise<boolean> => {
                if (hasPendingRestoreOrReadFailure(playlistId)) {
                    return false;
                }

                const types = getTypesForCacheScope(scope);
                if (types.length === 0)
                    return importTypes.every((type) => !isEnabled(type));

                if (scope === 'search' || !scope) {
                    const checks = await Promise.all(
                        types.map((type) =>
                            dataSource.hasContent(
                                playlistId,
                                toStreamType(type)
                            )
                        )
                    );
                    return (
                        checks.some(Boolean) &&
                        !hasPendingRestoreOrReadFailure(playlistId)
                    );
                }

                return (
                    (await hasCachedContentForType(playlistId, scope)) &&
                    !hasPendingRestoreOrReadFailure(playlistId)
                );
            };

            const isCurrentCachedHydrationContext = (
                playlistId: string,
                generation: number
            ): boolean => {
                if (cachedHydrationGeneration !== generation) {
                    return false;
                }

                const storeAny = getPortalStore();
                const currentPlaylist = storeAny.currentPlaylist?.();
                const currentPlaylistId = storeAny.playlistId?.();

                return (
                    currentPlaylistId === playlistId &&
                    (!currentPlaylist?.id || currentPlaylist.id === playlistId)
                );
            };

            const isCachedContentScopeReady = (
                scope?: XtreamCachedContentScope | null
            ): boolean => {
                const types = getTypesForCacheScope(scope);
                const loadStates = store.contentLoadStateByType();
                return types.every(
                    (type) =>
                        loadStates[type] === 'ready' ||
                        (types.length > 1 &&
                            loadStates[type] === 'idle' &&
                            missingLists.has(type))
                );
            };

            const blockCacheForPendingRestore = (
                playlistId: string,
                scope?: XtreamCachedContentScope | null
            ): boolean => {
                if (!hasPendingRestoreOrReadFailure(playlistId)) {
                    return false;
                }

                patchState(store, (state) => {
                    const nextLoadStates = {
                        ...state.contentLoadStateByType,
                    };
                    for (const type of getTypesForCacheScope(scope)) {
                        nextLoadStates[type] = 'error';
                    }

                    return {
                        isLoadingCategories: false,
                        isLoadingContent: false,
                        isContentInitialized: false,
                        isPendingRestoreBlocked: true,
                        contentInitBlockReason:
                            state.contentInitBlockReason ?? 'error',
                        contentLoadStateByType: nextLoadStates,
                    };
                });
                return true;
            };

            const executeCachedContentHydration = async (
                playlistId: string,
                scope: XtreamCachedContentScope | null | undefined,
                generation: number
            ): Promise<void> => {
                const types = getTypesForCacheScope(scope);
                markContentScopeLoading(scope, {
                    preserveInitialized: store.isContentInitialized(),
                });

                let cachedEntries: Array<{
                    type: ContentType;
                    categories: Awaited<
                        ReturnType<typeof dataSource.getCachedCategories>
                    >;
                    content: Awaited<
                        ReturnType<typeof dataSource.getCachedContent>
                    >;
                }>;

                try {
                    cachedEntries = await Promise.all(
                        types.map(async (type) => {
                            const [categories, content] = await Promise.all([
                                dataSource.getCachedCategories(
                                    playlistId,
                                    toCategoryType(type)
                                ),
                                takeWarmContentRead(playlistId, type) ??
                                    dataSource.getCachedContent(
                                        playlistId,
                                        toStreamType(type)
                                    ),
                            ]);

                            return { type, categories, content };
                        })
                    );
                } catch (error) {
                    if (
                        !isCurrentCachedHydrationContext(playlistId, generation)
                    ) {
                        return;
                    }

                    const errorBlockReason: XtreamContentInitBlockReason =
                        'error';
                    patchState(store, (state) => {
                        const nextLoadStates = {
                            ...state.contentLoadStateByType,
                        };

                        for (const type of types) {
                            nextLoadStates[type] = 'error';
                        }

                        return {
                            isLoadingCategories: false,
                            isLoadingContent: false,
                            contentInitBlockReason: errorBlockReason,
                            contentLoadStateByType: nextLoadStates,
                        };
                    });
                    throw error;
                }

                if (!isCurrentCachedHydrationContext(playlistId, generation)) {
                    return;
                }

                if (blockCacheForPendingRestore(playlistId, scope)) {
                    return;
                }

                patchState(store, (state) => {
                    const nextLoadStates = {
                        ...state.contentLoadStateByType,
                    };
                    const updates: Partial<ContentState> = {
                        isLoadingCategories: false,
                        isLoadingContent: false,
                        isImporting: false,
                        isContentInitialized: true,
                        isPendingRestoreBlocked: false,
                        contentInitBlockReason: null,
                    };

                    for (const entry of cachedEntries) {
                        if (types.length > 1 && !entry.content.length) {
                            missingLists.add(entry.type);
                            nextLoadStates[entry.type] = 'idle';
                            continue;
                        }
                        nextLoadStates[entry.type] = 'ready';

                        switch (entry.type) {
                            case 'live':
                                updates.liveCategories = entry.categories;
                                updates.liveStreams =
                                    asCachedContent<XtreamLiveStream>(
                                        entry.content
                                    );
                                break;
                            case 'vod':
                                updates.vodCategories = entry.categories;
                                updates.vodCategoriesPlaylistId = playlistId;
                                updates.vodStreams =
                                    asCachedContent<XtreamVodStream>(
                                        entry.content
                                    );
                                updates.vodStreamsPlaylistId = playlistId;
                                break;
                            case 'series':
                                updates.serialCategories = entry.categories;
                                updates.serialStreams =
                                    asCachedContent<XtreamSerieItem>(
                                        entry.content
                                    );
                                updates.serialStreamsPlaylistId = playlistId;
                                break;
                        }
                    }

                    updates.contentLoadStateByType = nextLoadStates;
                    if (reloadAfterInitialization) {
                        // Read before the change; the deferred reload below
                        // publishes the current rows instead.
                        for (const key of [
                            'liveCategories',
                            'vodCategories',
                            'serialCategories',
                            'liveStreams',
                            'vodStreams',
                            'serialStreams',
                        ] as const) {
                            if (key in updates) {
                                updates[key] = [];
                            }
                        }
                    }
                    return updates;
                });
                await runDeferredReload();
            };

            const hydrateCachedContentForScope = async (
                scope?: XtreamCachedContentScope | null
            ): Promise<void> => {
                const ctx = getCredentialsFromStore();
                if (!ctx) return;
                takeWarmCatalogStatuses(ctx.playlistId);

                if (blockCacheForPendingRestore(ctx.playlistId, scope)) {
                    return;
                }

                if (isCachedContentScopeReady(scope)) {
                    shownWarm = null;
                    patchState(store, {
                        isLoadingCategories: false,
                        isLoadingContent: false,
                        isContentInitialized: true,
                        isPendingRestoreBlocked: false,
                        contentInitBlockReason: null,
                    });
                    await runDeferredReload();
                    return;
                }

                const requestKey = getCachedHydrationKey(ctx.playlistId, scope);
                const inFlightRequest =
                    activeCachedHydrationPromises.get(requestKey);

                if (inFlightRequest) {
                    return inFlightRequest;
                }

                const generation = cachedHydrationGeneration;
                const request = executeCachedContentHydration(
                    ctx.playlistId,
                    scope,
                    generation
                ).finally(() => {
                    if (
                        activeCachedHydrationPromises.get(requestKey) ===
                        request
                    ) {
                        activeCachedHydrationPromises.delete(requestKey);
                    }
                });

                activeCachedHydrationPromises.set(requestKey, request);
                return request;
            };

            const publishImportPhase = (phase: string): void => {
                patchState(store, (state) => ({
                    // 'loading-cached' is a read-only presentation phase. It
                    // must not mark a real import as started: the error path
                    // gates cache cleanup on isImporting, so flagging a warm
                    // DB read would let a cancellation wipe the healthy
                    // cached catalog and force a full provider redownload.
                    isImporting:
                        state.isImporting || phase !== 'loading-cached',
                    importPhase: phase,
                }));
            };

            const publishTypedImportPhase =
                (type: ContentType, sessionId?: string, signal?: AbortSignal) =>
                (phase: string): void => {
                    if (
                        signal?.aborted ||
                        (sessionId &&
                            store.activeImportSessionId() !== sessionId)
                    )
                        return;
                    if (phase !== 'loading-cached') {
                        sessionRemoteWorkTypes.add(type);
                    }
                    publishImportPhase(phase);
                };

            const trackImportEvent = (event: DbOperationEvent): void => {
                const operationId = event.operationId;

                if (
                    store.contentInitBlockReason() === 'cancelled' &&
                    event.status !== 'cancelled' &&
                    event.status !== 'error' &&
                    event.status !== 'completed'
                ) {
                    return;
                }

                if (event.status === 'started' || event.status === 'progress') {
                    patchState(store, (state) => ({
                        isImporting: true,
                        importPhase: event.phase ?? state.importPhase,
                    }));
                }

                patchState(store, (state) => ({
                    importPhase: event.phase ?? state.importPhase,
                    activeImportOperationIds:
                        operationId == null
                            ? state.activeImportOperationIds
                            : event.status === 'completed' ||
                                event.status === 'cancelled' ||
                                event.status === 'error'
                              ? state.activeImportOperationIds.filter(
                                    (id) => id !== operationId
                                )
                              : state.activeImportOperationIds.includes(
                                      operationId
                                  )
                                ? state.activeImportOperationIds
                                : [
                                      ...state.activeImportOperationIds,
                                      operationId,
                                  ],
                    isCancellingImport: state.isCancellingImport,
                }));

                if (
                    event.operation === 'save-content' &&
                    store.activeImportContentType()
                ) {
                    // A save event proves this type is writing remote data,
                    // independent of the loading phase that preceded it.
                    const activeType = store.activeImportContentType();
                    if (activeType) {
                        sessionRemoteWorkTypes.add(activeType);
                    }
                    patchState(store, (state) => ({
                        activeImportCurrentCount:
                            event.current ?? state.activeImportCurrentCount,
                        activeImportTotalCount:
                            event.total ?? state.activeImportTotalCount,
                    }));
                }
            };

            const registerImportOperation = (operationId: string): void => {
                patchState(store, (state) => ({
                    activeImportOperationIds:
                        state.activeImportOperationIds.includes(operationId)
                            ? state.activeImportOperationIds
                            : [...state.activeImportOperationIds, operationId],
                }));
            };

            const setImportStatus = async (
                playlistId: string,
                type: ContentType,
                status: XtreamImportStatus
            ): Promise<void> => {
                if (!usesSqlite) return;
                const importType = type === 'vod' ? 'movie' : type;
                const saved = await databaseService.setXtreamImportStatus(
                    playlistId,
                    importType,
                    status
                );
                if (!saved && status === 'completed') {
                    throw new Error(
                        'Could not persist catalog completion status.'
                    );
                }
            };

            /** The enabled catalogs' import statuses; null when unreadable. */
            const readCatalogStatuses = async (
                playlistId: string
            ): Promise<readonly XtreamImportStatus[] | null> => {
                if (!usesSqlite) return null;
                try {
                    return await Promise.all(
                        importTypes
                            .filter(isEnabled)
                            .map((type) =>
                                databaseService.getXtreamImportStatus(
                                    playlistId,
                                    toStreamType(type)
                                )
                            )
                    );
                } catch {
                    return null;
                }
            };

            /** The same, asked at the tab: null once late or for another. */
            const takeStatusesAsked = (
                playlistId: string
            ): ReturnType<typeof readCatalogStatuses> | null => {
                const asked = statusesAsked;
                statusesAsked = null;
                if (
                    asked?.playlistId !== playlistId ||
                    Date.now() - asked.at > ASKED_MS
                ) {
                    return null;
                }
                return Promise.resolve(
                    importTypes
                        .filter(isEnabled)
                        .map((type) => asked.byType.get(type) ?? 'idle')
                );
            };

            /**
             * Lists given on an answer asked at the tab, shown or not: changed
             * since, they are read again, as after any change.
             */
            const reloadIfChangedSinceAsked = async (
                playlistId: string,
                given: readonly Promise<unknown>[]
            ): Promise<void> => {
                if (!dataSource.aheadStillTrue) return;
                await Promise.all(
                    given.map((read) => read.catch(() => undefined))
                );
                if (
                    (await dataSource.aheadStillTrue()) ||
                    getCredentialsFromStore()?.playlistId !== playlistId
                ) {
                    return;
                }
                await methods.reloadCategories();
                await methods.reloadCachedContent();
            };

            /**
             * Every enabled catalog finished its import, so a saved read that
             * returns rows is exactly what `loadContent` (Electron data
             * source) would return. Any doubt — a check that fails — answers
             * false and keeps the reads one at a time.
             */
            const areAllCompleted = (
                statuses: readonly XtreamImportStatus[] | null
            ): boolean => !!statuses?.every((status) => status === 'completed');

            /**
             * The account already had a catalog: one is finished, or a
             * refresh of this session emptied it to import it again (which
             * sends its statuses back to 'idle').
             */
            const hadCatalog = (
                playlistId: string,
                statuses: readonly XtreamImportStatus[] | null
            ): boolean =>
                !!statuses?.includes('completed') ||
                sourceActivity.hadCatalog(playlistId);

            /** Shows one type's rows; none while a deferred reload waits. */
            const publishContentRows = (
                type: ContentType,
                playlistId: string,
                content: readonly unknown[]
            ): void => {
                const phase =
                    type === 'live'
                        ? RENDERER_PERFORMANCE_PHASE.XTREAM_PUBLISH_LIVE
                        : type === 'vod'
                          ? RENDERER_PERFORMANCE_PHASE.XTREAM_PUBLISH_VOD
                          : RENDERER_PERFORMANCE_PHASE.XTREAM_PUBLISH_SERIES;
                const rows = reloadAfterInitialization ? [] : content;
                measureRendererPerformancePhase(
                    phase,
                    () => {
                        switch (type) {
                            case 'live':
                                patchState(store, {
                                    liveStreams:
                                        asCachedContent<XtreamLiveStream>(rows),
                                });
                                // « Tout » sorts them read (1-m).
                                readChannelNamesAhead(store.liveStreams());
                                break;
                            case 'vod':
                                patchState(store, {
                                    vodStreams:
                                        asCachedContent<XtreamVodStream>(rows),
                                    vodStreamsPlaylistId: playlistId,
                                });
                                break;
                            case 'series':
                                patchState(store, {
                                    serialStreams:
                                        asCachedContent<XtreamSerieItem>(rows),
                                    serialStreamsPlaylistId: playlistId,
                                });
                        }
                    },
                    () => ({ items: content.length })
                );
                // Read elsewhere than behind the resting home, its titles are
                // worked out from here, not in one go at the click.
                if (type !== 'live') {
                    workOutRowsAhead(
                        toStreamType(type),
                        rows as readonly object[]
                    );
                }
                updateContentTypeLoadState(type, 'ready');
            };

            const finalizePendingContentLoadStates = (
                completedTypes: Set<ContentType>,
                loadState: XtreamContentLoadState
            ): void => {
                patchState(store, (state) => {
                    const nextLoadStates = {
                        ...state.contentLoadStateByType,
                    };

                    for (const type of importTypes.filter(isEnabled)) {
                        if (completedTypes.has(type)) {
                            continue;
                        }

                        nextLoadStates[type] = loadState;
                    }

                    return {
                        contentLoadStateByType: nextLoadStates,
                    };
                });
            };

            const executeContentInitialization = async (
                ignoreBlockedState = false
            ): Promise<void> => {
                const ctx = getCredentialsFromStore();
                if (!ctx) return;

                if (
                    !ignoreBlockedState &&
                    hasCancelledPlaylistInitializationLock(ctx.playlistId)
                ) {
                    patchState(store, {
                        contentInitBlockReason: 'cancelled',
                    });
                    return;
                }

                // Skip duplicate route-session triggers while initialization is
                // already running. The workspace session currently syncs from
                // multiple entry points during bootstrap, and without this guard
                // Electron can duplicate the same Xtream load work.
                // DEFAUT-FILMS-VIDE-AU-RETOUR-D-INTERNET-F3 (24 Dec 2026):
                // opened without the network, the saved lists of the section
                // on screen said « initialized » for all three; the network
                // back, Films and Séries stayed empty. Done is every type
                // 'ready': the others load now, beside those shown.
                const initialized = store.isContentInitialized();
                const isReady = (type: ContentType): boolean =>
                    store.contentLoadStateByType()[type] === 'ready';
                if (
                    (!ignoreBlockedState && store.contentInitBlockReason()) ||
                    store.isCancellingImport() ||
                    (initialized &&
                        importTypes.filter(isEnabled).every(isReady)) ||
                    store.activeImportSessionId()
                ) {
                    return;
                }

                // 3R-HORS-LIGNE-RETOUR-AUTRE-PAGE-F1: the retry of a load that
                // failed after the films keeps the films — still 'ready', on
                // screen and not asked again — and loads the series only.
                // Never for another account, nor a type no longer 'ready'
                // (sent back to loading, or its cached read failed, since).
                // Rows a reload withheld meanwhile are read again once the
                // retry succeeds (`runDeferredReload`), as after any first load.
                const failure = typesLoadedBeforeFailure;
                typesLoadedBeforeFailure = null;
                const keptTypes = new Set<ContentType>(
                    importTypes.filter(
                        (type) =>
                            isReady(type) &&
                            (initialized ||
                                (failure?.playlistId === ctx.playlistId &&
                                    failure.types.has(type)))
                    )
                );
                // What was shown while the provider answered is kept the same
                // way; only its completion mark is still rewritten.
                const warm = shownWarm;
                shownWarm = null;
                const warmTypes = new Set<ContentType>(
                    importTypes.filter(
                        (type) =>
                            warm?.playlistId === ctx.playlistId &&
                            warm.types.has(type) &&
                            isReady(type)
                    )
                );
                warmTypes.forEach((type) => keptTypes.add(type));
                const startState = (
                    type: ContentType
                ): XtreamContentLoadState =>
                    !isEnabled(type) || keptTypes.has(type)
                        ? 'ready'
                        : 'loading';

                const importSessionId = databaseService.createOperationId(
                    'xtream-import-session'
                );

                const importController = new AbortController();
                activeImportAbortController = importController;
                sessionRemoteWorkTypes.clear();
                patchState(store, {
                    isContentInitialized: false,
                    isImporting: false,
                    isCancellingImport: false,
                    importCount: 0,
                    importPhase: null,
                    itemsToImport: 0,
                    activeImportContentType: null,
                    activeImportCurrentCount: 0,
                    activeImportTotalCount: 0,
                    activeImportSessionId: importSessionId,
                    activeImportOperationIds: [],
                    contentLoadStateByType: {
                        live: startState('live'),
                        vod: startState('vod'),
                        series: startState('series'),
                    },
                });

                const completedTypes = new Set<ContentType>(keptTypes);

                try {
                    // Capture parked state before publishing any imported
                    // content. A retry may load each type from the DB without
                    // emitting an import phase, so the store-owned gate is what
                    // prevents source-pin edits until replay is consumed.
                    const initialRestoreSnapshot =
                        pendingRestoreService.getSnapshotOrThrow(
                            ctx.playlistId
                        );
                    patchState(store, {
                        isPendingRestoreBlocked:
                            initialRestoreSnapshot !== null,
                    });
                    // A parked restore is replayed over a whole new import,
                    // as before: nothing is kept.
                    if (initialRestoreSnapshot) {
                        for (const type of keptTypes) {
                            completedTypes.delete(type);
                            updateContentTypeLoadState(type, 'loading');
                        }
                        keptTypes.clear();
                        warmTypes.clear();
                    }

                    // Legacy favorites become durable before any network request,
                    // even if the provider stays offline through this import.
                    if (initialRestoreSnapshot) {
                        await dataSource.restoreFavoriteSnapshots?.(
                            ctx.playlistId,
                            initialRestoreSnapshot.state
                        );
                        throwIfImportCancelled(importSessionId);
                    }

                    // Read beside the categories, which never wait for them:
                    // the loading screen learns at once whether this is the
                    // account's first import (idea 111). A warm start already
                    // read them for its reads ahead; after a restore they are
                    // always read again.
                    const warmStatuses = takeWarmCatalogStatuses(
                        ctx.playlistId
                    );
                    const catalogStatuses =
                        warmStatuses && !initialRestoreSnapshot
                            ? warmStatuses.then(
                                  (statuses) =>
                                      statuses ??
                                      readCatalogStatuses(ctx.playlistId)
                              )
                            : readCatalogStatuses(ctx.playlistId);
                    void catalogStatuses.then((statuses) => {
                        if (store.activeImportSessionId() !== importSessionId)
                            return;
                        patchState(store, {
                            isFirstImport: !hadCatalog(
                                ctx.playlistId,
                                statuses
                            ),
                        });
                    });

                    // Electron content persistence maps remote category IDs
                    // to internal DB category rows, so categories must exist
                    // before content import starts.
                    await methods.fetchAllCategories({
                        sessionId: importSessionId,
                        signal: importController.signal,
                        keptTypes,
                    });
                    throwIfImportCancelled(importSessionId);
                    await methods.fetchAllContent({
                        importSessionId,
                        sessionId: importSessionId,
                        signal: importController.signal,
                        completedTypes,
                        warmTypes,
                        catalogStatuses,
                    });
                    throwIfImportCancelled(importSessionId);

                    // Only the revision captured before import belongs to this
                    // content generation. A newer revision may come from a
                    // refresh that has deleted the catalog and must remain
                    // parked until its own replacement import completes.
                    const currentRestoreSnapshot =
                        pendingRestoreService.getSnapshotOrThrow(
                            ctx.playlistId
                        );
                    patchState(store, {
                        isPendingRestoreBlocked:
                            currentRestoreSnapshot !== null,
                    });

                    // Restore user data if needed
                    if (initialRestoreSnapshot) {
                        try {
                            throwIfImportCancelled(importSessionId);
                            const restoreOperationId =
                                databaseService.createOperationId(
                                    'xtream-restore'
                                );
                            registerImportOperation(restoreOperationId);
                            patchState(store, {
                                importPhase: 'restoring-favorites',
                            });
                            const restoreResult =
                                await pendingRestoreService.applyAndConsume(
                                    ctx.playlistId,
                                    initialRestoreSnapshot,
                                    async (pendingState) => {
                                        throwIfImportCancelled(importSessionId);
                                        await dataSource.restoreUserData(
                                            ctx.playlistId,
                                            pendingState,
                                            {
                                                onEvent: trackImportEvent,
                                                operationId: restoreOperationId,
                                            }
                                        );
                                        throwIfImportCancelled(importSessionId);
                                    }
                                );
                            if (restoreResult === 'consume-failed') {
                                throw new Error(
                                    `Clearing pending restore state for "${ctx.playlistId}" failed.`
                                );
                            }
                        } catch (err) {
                            throwIfImportCancelled(importSessionId);

                            if (!isDbAbortError(err)) {
                                logger.error('Error restoring user data', err);
                            }

                            throw err;
                        }
                    }

                    const isRestoreStillPending =
                        hasPendingRestoreOrReadFailure(ctx.playlistId);
                    patchState(store, {
                        isPendingRestoreBlocked: isRestoreStillPending,
                    });
                    if (isRestoreStillPending) {
                        return;
                    }

                    throwIfImportCancelled(importSessionId);

                    // Mark as initialized so next routings won't re-trigger it
                    clearCancelledPlaylistInitializationLock(ctx.playlistId);
                    patchState(store, {
                        isContentInitialized: true,
                        contentInitBlockReason: null,
                    });
                    // A reload requested during the hydration withheld the
                    // rows it published; read them again now.
                    await runDeferredReload();
                } catch (error) {
                    if (store.isImporting() && usesSqlite) {
                        const { finalizePendingImportTypes } =
                            await import('./xtream-import-failure');
                        await finalizePendingImportTypes(
                            databaseService,
                            ctx.playlistId,
                            importTypes,
                            completedTypes,
                            sessionRemoteWorkTypes,
                            isDbAbortError(error) ? 'cancelled' : 'failed'
                        );
                    }

                    finalizePendingContentLoadStates(
                        completedTypes,
                        isDbAbortError(error) ? 'idle' : 'error'
                    );

                    if (isDbAbortError(error)) {
                        patchState(store, (state) => ({
                            contentInitBlockReason:
                                state.contentInitBlockReason ?? 'cancelled',
                        }));
                    } else {
                        if (completedTypes.size > 0) {
                            typesLoadedBeforeFailure = {
                                playlistId: ctx.playlistId,
                                types: new Set(completedTypes),
                            };
                        }
                        const requestBlockReason =
                            error instanceof Error &&
                            'code' in error &&
                            error.code === 'PROVIDER_RESPONSE_TOO_LARGE'
                                ? 'response-too-large'
                                : 'error';
                        patchState(store, {
                            contentInitBlockReason:
                                resolveInitBlockReason(
                                    getPortalStore().portalStatus?.()
                                ) ?? requestBlockReason,
                        });
                        logger.error('Error initializing content', error);
                    }
                } finally {
                    importController.abort();
                    if (activeImportAbortController === importController) {
                        activeImportAbortController = null;
                    }
                    measureRendererPerformancePhase(
                        RENDERER_PERFORMANCE_PHASE.XTREAM_IMPORT_TERMINAL,
                        () =>
                            patchState(store, {
                                isImporting: false,
                                isFirstImport: false,
                                isCancellingImport: false,
                                importCount: 0,
                                importPhase: null,
                                itemsToImport: 0,
                                activeImportContentType: null,
                                activeImportCurrentCount: 0,
                                activeImportTotalCount: 0,
                                activeImportSessionId: null,
                                activeImportOperationIds: [],
                            }),
                        () => ({
                            items:
                                store.liveStreams().length +
                                store.vodStreams().length +
                                store.serialStreams().length,
                        })
                    );
                }
            };

            const runContentInitialization = async (
                ignoreBlockedState = false
            ): Promise<void> => {
                if (activeInitializationPromise) {
                    return activeInitializationPromise;
                }

                // Deletion and refreshes wait for the import's writes.
                const playlistId = getCredentialsFromStore()?.playlistId;
                const release = playlistId
                    ? sourceActivity.begin([playlistId])
                    : undefined;
                const initializationPromise = executeContentInitialization(
                    ignoreBlockedState
                ).finally(() => {
                    release?.();
                    if (activeInitializationPromise === initializationPromise) {
                        activeInitializationPromise = null;
                    }
                });

                activeInitializationPromise = initializationPromise;
                return initializationPromise;
            };

            const methods = {
                setContentInitBlockReason(
                    reason: XtreamContentInitBlockReason | null
                ): void {
                    patchState(store, (state) => ({
                        contentInitBlockReason:
                            reason === null &&
                            state.contentInitBlockReason === 'cancelled'
                                ? state.contentInitBlockReason
                                : reason,
                    }));
                },

                /**
                 * Fetch all categories in parallel
                 */
                async fetchAllCategories(options?: {
                    sessionId?: string;
                    signal?: AbortSignal;
                    /** Loaded before a failure: their categories stay as they are. */
                    keptTypes?: ReadonlySet<ContentType>;
                }): Promise<void> {
                    const ctx = getCredentialsFromStore();
                    if (!ctx) return;

                    patchState(store, { isLoadingCategories: true });

                    try {
                        const requests = importTypes.map((type) =>
                            options?.keptTypes?.has(type)
                                ? null
                                : dataSource.getCategories(
                                      ctx.playlistId,
                                      ctx.credentials,
                                      type,
                                      {
                                          sessionId: options?.sessionId,
                                          signal: options?.signal,
                                          onPhaseChange:
                                              publishTypedImportPhase(
                                                  type,
                                                  options?.sessionId,
                                                  options?.signal
                                              ),
                                      }
                                  )
                        );
                        const [live, vod, series] = await Promise.all(
                            requests
                        ).catch(async (error: unknown) => {
                            if (
                                options?.sessionId &&
                                store.activeImportSessionId() ===
                                    options.sessionId
                            ) {
                                activeImportAbortController?.abort();
                                await xtreamApiService.cancelSession(
                                    options.sessionId
                                );
                            }
                            // Cleanup waits for every category writer in this session.
                            await Promise.all(
                                requests.map((request) =>
                                    request?.catch(() => undefined)
                                )
                            );
                            throw error;
                        });
                        throwIfImportCancelled(options?.sessionId);

                        // This span ends after synchronous store publication;
                        // the renderer probe owns paint observation. A kept
                        // type (null: not asked) keeps its categories.
                        measureRendererPerformancePhase(
                            RENDERER_PERFORMANCE_PHASE.XTREAM_PUBLISH_CATEGORIES,
                            () =>
                                patchState(store, {
                                    ...(live
                                        ? {
                                              liveCategories:
                                                  reloadAfterInitialization
                                                      ? []
                                                      : live,
                                          }
                                        : {}),
                                    ...(vod
                                        ? {
                                              vodCategories:
                                                  reloadAfterInitialization
                                                      ? []
                                                      : vod,
                                          }
                                        : {}),
                                    vodCategoriesPlaylistId: ctx.playlistId,
                                    ...(series
                                        ? {
                                              serialCategories:
                                                  reloadAfterInitialization
                                                      ? []
                                                      : series,
                                          }
                                        : {}),
                                    isLoadingCategories: false,
                                }),
                            () => ({
                                items:
                                    (live?.length ?? 0) +
                                    (vod?.length ?? 0) +
                                    (series?.length ?? 0),
                            })
                        );
                    } catch (error) {
                        if (!isDbAbortError(error)) {
                            logger.error('Error fetching categories', error);
                        }
                        patchState(store, { isLoadingCategories: false });
                        throw error;
                    }
                },

                /**
                 * Fetch all content/streams with shared progress tracking
                 */
                async fetchAllContent(options?: {
                    importSessionId?: string;
                    sessionId?: string;
                    signal?: AbortSignal;
                    completedTypes?: Set<ContentType>;
                    /** Shown by `publishWarmContent`, among `completedTypes`. */
                    warmTypes?: ReadonlySet<ContentType>;
                    /** Already asked by the caller; read here otherwise. */
                    catalogStatuses?: ReturnType<typeof readCatalogStatuses>;
                }): Promise<void> {
                    const ctx = getCredentialsFromStore();
                    if (!ctx) return;

                    patchState(store, { isLoadingContent: true });

                    // Types already done when it starts: kept from a load that
                    // failed after them (3R-HORS-LIGNE-RETOUR-AUTRE-PAGE-F1),
                    // neither asked again nor published again.
                    const alreadyLoaded = new Set(options?.completedTypes);

                    // Track combined progress across all content types
                    let totalItems = 0;
                    let importedItems = 0;

                    const onTotal = (count: number) => {
                        totalItems += count;
                        patchState(store, {
                            itemsToImport: totalItems,
                            activeImportTotalCount: count,
                        });
                    };

                    const onProgress = (count: number) => {
                        importedItems += count;
                        patchState(store, (state) => ({
                            importCount: importedItems,
                            activeImportCurrentCount:
                                state.activeImportCurrentCount + count,
                        }));
                    };

                    const requestContent = (
                        type: ContentType,
                        next?: ContentType
                    ) => {
                        const operationId =
                            databaseService.createOperationId(
                                'db-save-content'
                            );
                        registerImportOperation(operationId);
                        return dataSource.getContent(
                            ctx.playlistId,
                            ctx.credentials,
                            toStreamType(type),
                            onProgress,
                            onTotal,
                            {
                                operationId,
                                sessionId: options?.sessionId,
                                signal: options?.signal,
                                ...(next && { nextType: toStreamType(next) }),
                                onEvent: (event) => {
                                    if (
                                        !options?.importSessionId ||
                                        store.activeImportSessionId() ===
                                            options.importSessionId
                                    )
                                        trackImportEvent(event);
                                },
                                onPhaseChange: publishTypedImportPhase(
                                    type,
                                    options?.sessionId,
                                    options?.signal
                                ),
                            }
                        );
                    };

                    // A saved catalog read with what `loadContent` gives its
                    // own: the 'loading-cached' phase and the session's
                    // cancellation. It saves nothing, so it registers no
                    // database operation; a type handed back to
                    // `requestContent` registers its own.
                    const readSavedContent = async (
                        type: ContentType,
                        read: ReturnType<typeof dataSource.getCachedContent>
                    ) => {
                        publishTypedImportPhase(
                            type,
                            options?.sessionId,
                            options?.signal
                        )('loading-cached');
                        const content = await read;
                        options?.signal?.throwIfAborted();
                        return content;
                    };

                    try {
                        // A warm start only reads the saved catalogs: they go
                        // to the database together (one worker queue, the
                        // copies overlapped) and are still published below,
                        // one type after the other, in the same order. A read
                        // that comes back empty hands its type to
                        // `requestContent`, one at a time, as before.
                        const savedReads = new Map<
                            ContentType,
                            ReturnType<typeof readSavedContent>
                        >();
                        const statuses = await (options?.catalogStatuses ??
                            readCatalogStatuses(ctx.playlistId));
                        const isWarmStart = areAllCompleted(statuses);
                        if (isWarmStart) {
                            for (const type of importTypes.filter(isEnabled)) {
                                if (alreadyLoaded.has(type)) continue;
                                const read = readSavedContent(
                                    type,
                                    takeWarmContentRead(ctx.playlistId, type) ??
                                        dataSource.getCachedContent(
                                            ctx.playlistId,
                                            toStreamType(type)
                                        )
                                );
                                // Awaited in order below; a failure there leaves
                                // the later reads unobserved, never unhandled.
                                read.catch(() => undefined);
                                savedReads.set(type, read);
                            }
                        }

                        // A saved read only comes from a warm start, whose
                        // statuses already read 'completed': rewriting one
                        // (which relinks the favorites, 63-110 ms behind the
                        // other reads in the worker queue, fenêtre 1, 27 nov.
                        // 2026) must not hold its catalog back. The rewrites
                        // still go out in the same order and are awaited
                        // below; a failed one loses nothing that is not
                        // already stored, so it is logged, not thrown.
                        const statusRewrites: Promise<void>[] = [];
                        const addStatusRewrite = (
                            rewrite: Promise<void>
                        ): void => {
                            statusRewrites.push(
                                rewrite.catch((error) =>
                                    logger.warn(
                                        'Could not rewrite a warm catalog status',
                                        error
                                    )
                                )
                            );
                        };
                        const freshTypes: ContentType[] = [];
                        // Idea 111: with the pages free while the account
                        // imports again, the open one fills first — looked up
                        // at each turn, so it follows the user. A first import
                        // keeps the order its loading screen lists, a warm
                        // start the one of its reads.
                        const openPageFirst =
                            !isWarmStart &&
                            hadCatalog(ctx.playlistId, statuses);
                        const pending = importTypes.filter(
                            (type) =>
                                isEnabled(type) &&
                                (options?.warmTypes?.has(type) ||
                                    !alreadyLoaded.has(type))
                        );
                        while (pending.length) {
                            throwIfImportCancelled(options?.importSessionId);
                            const openPage = openPageFirst
                                ? pending.indexOf(openScope as ContentType)
                                : 0;
                            const [type] = pending.splice(
                                Math.max(openPage, 0),
                                1
                            );
                            const isLast = pending.length === 0;
                            if (options?.warmTypes?.has(type)) {
                                addStatusRewrite(
                                    setImportStatus(
                                        ctx.playlistId,
                                        type,
                                        'completed'
                                    )
                                );
                                if (isLast)
                                    patchState(store, {
                                        isLoadingContent: false,
                                    });
                                continue;
                            }
                            setActiveImportProgress(type);
                            const savedContent = await savedReads.get(type);
                            // Only a first import knows its next list for
                            // sure: any other follows the page he opens.
                            const content = savedContent?.length
                                ? savedContent
                                : await requestContent(
                                      type,
                                      isWarmStart || openPageFirst
                                          ? undefined
                                          : pending[0]
                                  );
                            throwIfImportCancelled(options?.importSessionId);
                            const rewrite = setImportStatus(
                                ctx.playlistId,
                                type,
                                'completed'
                            );
                            if (content === savedContent) {
                                addStatusRewrite(rewrite);
                            } else {
                                await rewrite;
                                freshTypes.push(type);
                            }
                            options?.completedTypes?.add(type);
                            publishContentRows(type, ctx.playlistId, content);
                            if (isLast)
                                patchState(store, { isLoadingContent: false });
                        }
                        await Promise.all(statusRewrites);
                        // 3R-COMPTE-RAJOUTE-AFFICHAGE: a fresh import read its
                        // categories before its titles; a type whose titles
                        // name « Aussi en français » has them read again.
                        for (const type of freshTypes) {
                            const vod = type === 'vod';
                            if (
                                reloadAfterInitialization ||
                                !lacksAlsoInFrenchCategory(
                                    type,
                                    vod
                                        ? store.vodCategories()
                                        : store.serialCategories(),
                                    vod
                                        ? store.vodStreams()
                                        : store.serialStreams()
                                )
                            )
                                continue;
                            const categories = await dataSource
                                .getCategories(
                                    ctx.playlistId,
                                    ctx.credentials,
                                    type
                                )
                                .catch((error: unknown) => {
                                    logger.warn(
                                        'Could not read the categories again',
                                        error
                                    );
                                    return null;
                                });
                            throwIfImportCancelled(options?.importSessionId);
                            if (
                                categories &&
                                !reloadAfterInitialization &&
                                getPortalStore().playlistId?.() ===
                                    ctx.playlistId
                            )
                                patchState(
                                    store,
                                    vod
                                        ? { vodCategories: categories }
                                        : { serialCategories: categories }
                                );
                        }
                        patchState(store, { isLoadingContent: false });
                    } catch (error) {
                        if (!isDbAbortError(error)) {
                            logger.error('Error fetching content', error);
                        }
                        patchState(store, { isLoadingContent: false });
                        throw error;
                    }
                },

                /**
                 * Initialize content (fetch categories and content)
                 */
                async initializeContent(): Promise<void> {
                    await runContentInitialization();
                },

                reconcilePendingRestoreBlock(): boolean {
                    const ctx = getCredentialsFromStore();
                    if (!ctx) {
                        return false;
                    }

                    const isBlocked = hasPendingRestoreOrReadFailure(
                        ctx.playlistId
                    );
                    patchState(store, (state) => ({
                        isPendingRestoreBlocked: isBlocked,
                        contentInitBlockReason:
                            isBlocked && !state.activeImportSessionId
                                ? (state.contentInitBlockReason ?? 'error')
                                : state.contentInitBlockReason,
                    }));
                    return isBlocked;
                },

                /** The page open, null for one that reads no list. */
                openScope: (): XtreamCachedContentScope | null => openScope,

                setOpenScope(scope: XtreamCachedContentScope | null): void {
                    openScope = scope;
                },

                async hasUsableOfflineCache(
                    scope?: XtreamCachedContentScope | null
                ): Promise<boolean> {
                    const ctx = getCredentialsFromStore();
                    if (!ctx) {
                        return false;
                    }

                    return hasCachedContentForScope(ctx.playlistId, scope);
                },

                prepareContentLoading(
                    scope?: XtreamCachedContentScope | null
                ): void {
                    markContentScopeLoading(scope);
                },

                isCachedContentScopeReady(
                    scope?: XtreamCachedContentScope | null
                ): boolean {
                    const ctx = getCredentialsFromStore();
                    return (
                        (!ctx ||
                            !hasPendingRestoreOrReadFailure(ctx.playlistId)) &&
                        isCachedContentScopeReady(scope)
                    );
                },

                async hydrateCachedContent(
                    scope?: XtreamCachedContentScope | null
                ): Promise<void> {
                    await hydrateCachedContentForScope(scope);
                },

                /**
                 * The pointer reaches the tab of an account not open yet: what
                 * its click asks the database before showing the list read
                 * ahead — whole, and still true — is asked now. The page then
                 * opens on its titles, never on an empty image first.
                 */
                async askWarmContentAhead(playlistId: string): Promise<void> {
                    if (
                        !usesSqlite ||
                        !dataSource.askAhead ||
                        (store.isContentInitialized() &&
                            getPortalStore().playlistId?.() === playlistId) ||
                        store.activeImportSessionId() ||
                        hasPendingRestoreOrReadFailure(playlistId) ||
                        hasCancelledPlaylistInitializationLock(playlistId)
                    ) {
                        return;
                    }
                    const at = Date.now();
                    const [statuses] = await Promise.all([
                        Promise.all(
                            importTypes.map((type) =>
                                databaseService.getXtreamImportStatus(
                                    playlistId,
                                    toStreamType(type)
                                )
                            )
                        ),
                        dataSource.askAhead(),
                    ]);
                    statusesAsked = {
                        playlistId,
                        at,
                        byType: new Map(
                            importTypes.map((type, i) => [type, statuses[i]])
                        ),
                    };
                },

                /**
                 * Starts reading the scope's saved catalogs while the route
                 * waits for the provider status, when every catalog finished
                 * its import. Publishes nothing: `publishWarmContent` shows
                 * the open page's own; the initialization or the cached
                 * hydration chosen after the status takes the other reads.
                 * Resolves once the reads are started, not read.
                 */
                async prefetchWarmContent(
                    scope?: XtreamCachedContentScope | null
                ): Promise<void> {
                    warmContentPrefetch = null;
                    const ctx = getCredentialsFromStore();
                    const types = usesSqlite
                        ? getTypesReadAheadForScope(scope)
                        : getTypesForCacheScope(scope);
                    if (
                        !ctx ||
                        types.length === 0 ||
                        store.isContentInitialized() ||
                        store.activeImportSessionId() ||
                        hasPendingRestoreOrReadFailure(ctx.playlistId) ||
                        hasCancelledPlaylistInitializationLock(ctx.playlistId)
                    ) {
                        return;
                    }
                    if (!usesSqlite) {
                        await readListsOnHandAhead(ctx.playlistId, types);
                        return;
                    }
                    // Asked before the rows, answered with them: a catalog
                    // that is not whole drops what was read.
                    const statuses =
                        takeStatusesAsked(ctx.playlistId) ??
                        readCatalogStatuses(ctx.playlistId);

                    // The page's categories first: the database answers one
                    // read at a time, and the page waits for both.
                    const pages =
                        scope && scope !== 'search'
                            ? [
                                  {
                                      type: scope,
                                      categories:
                                          dataSource.getCachedCategories(
                                              ctx.playlistId,
                                              toCategoryType(scope)
                                          ),
                                  },
                              ]
                            : [];
                    for (const { categories } of pages)
                        categories.catch(() => undefined);

                    const reads = new Map<
                        ContentType,
                        ReturnType<typeof dataSource.getCachedContent>
                    >();
                    for (const type of types) {
                        const read = dataSource.getCachedContent(
                            ctx.playlistId,
                            toStreamType(type)
                        );
                        // Its taker sees a failure; one never taken is
                        // dropped, never unhandled.
                        read.catch(() => undefined);
                        reads.set(type, read);
                    }
                    const prefetch = {
                        playlistId: ctx.playlistId,
                        reads,
                        pages,
                        statuses,
                    };
                    // Set before that answer: what drops it meanwhile (a
                    // reset, its categories read again) drops it for good.
                    warmContentPrefetch = prefetch;
                    void reloadIfChangedSinceAsked(ctx.playlistId, [
                        ...pages.map(({ categories }) => categories),
                        ...reads.values(),
                    ]);
                    const whole = areAllCompleted(await statuses);
                    if (!whole && warmContentPrefetch === prefetch) {
                        warmContentPrefetch = null;
                    }
                },

                /**
                 * Shows the open page's saved catalog as soon as it is read,
                 * without waiting for the provider: Films waited for its
                 * answer (194 ms, median of 6 visits, 27 Nov 2026) with its
                 * films already read. Whatever that answer is, these are the
                 * rows shown after it. Any doubt — nothing saved, a restore, an
                 * import, another account, a reload asked meanwhile — shows
                 * nothing and leaves the read to the path chosen after the
                 * status. The loading flags stay with that path. Without a
                 * database, the search's lists show the same way, each once
                 * read: its films no longer wait for the channels.
                 */
                async publishWarmContent(): Promise<void> {
                    const prefetch = warmContentPrefetch;
                    if (!prefetch) return;
                    const { playlistId, reads, pages } = prefetch;
                    const types = new Set<ContentType>();
                    for (const page of pages) {
                        const read = reads.get(page.type);
                        if (!read) continue;
                        const [categories, content] = await Promise.all([
                            page.categories,
                            read,
                        ]);
                        if (
                            // Reset, or its categories read again, since.
                            warmContentPrefetch !== prefetch ||
                            getCredentialsFromStore()?.playlistId !==
                                playlistId ||
                            store.activeImportSessionId() ||
                            store.isContentBlocked() ||
                            reloadAfterInitialization ||
                            hasPendingRestoreOrReadFailure(playlistId)
                        ) {
                            return;
                        }
                        if (!categories.length || !content.length) continue;

                        reads.delete(page.type);
                        switch (page.type) {
                            case 'live':
                                patchState(store, {
                                    liveCategories: categories,
                                });
                                break;
                            case 'vod':
                                patchState(store, {
                                    vodCategories: categories,
                                    vodCategoriesPlaylistId: playlistId,
                                });
                                break;
                            case 'series':
                                patchState(store, {
                                    serialCategories: categories,
                                });
                        }
                        publishContentRows(page.type, playlistId, content);
                        types.add(page.type);
                        shownWarm = { playlistId, types };
                    }
                },

                /** Drops the reads no path took (the route sync settled). */
                releaseWarmContentPrefetch(): void {
                    warmContentPrefetch = null;
                },

                /** `byItself`: nobody pressed « Réessayer ». */
                async retryContentInitialization(
                    byItself = false
                ): Promise<void> {
                    // FIRST, before the status check below: that check is the
                    // one request a tripped connectivity guard would fast-fail,
                    // and its 'unavailable' verdict returns early — so a reset
                    // placed any later would never run and this button would
                    // silently do nothing for the guard's whole window.
                    await resetHostConnectivityGuard(
                        dataService,
                        getCredentialsFromStore()?.credentials.serverUrl
                    );

                    const portalStatus =
                        (await getPortalStore().checkPortalStatus?.()) ??
                        getPortalStore().portalStatus?.() ??
                        'unavailable';
                    const blockReason = resolveInitBlockReason(portalStatus);
                    const ctx = getCredentialsFromStore();
                    const cacheScope = openScope;
                    missingLists.clear();
                    if (ctx) dataSource.forgetMissingLists?.(ctx.playlistId);

                    if (blockReason) {
                        if (
                            ctx &&
                            (await hasCachedContentForScope(
                                ctx.playlistId,
                                cacheScope
                            ))
                        ) {
                            clearCancelledPlaylistInitializationLock(
                                ctx.playlistId
                            );
                            await hydrateCachedContentForScope(cacheScope);
                            return;
                        }

                        patchState(store, {
                            contentInitBlockReason: blockReason,
                        });
                        return;
                    }

                    if (byItself && ctx && (await loadWaits(ctx.playlistId))) {
                        // It answers: no longer « out of reach », unless he
                        // pressed « Réessayer » or left meanwhile.
                        if (
                            store.contentInitBlockReason() === 'unavailable' &&
                            getCredentialsFromStore()?.playlistId ===
                                ctx.playlistId
                        ) {
                            patchState(store, {
                                contentInitBlockReason: 'error',
                            });
                        }
                        return;
                    }

                    patchState(store, {
                        contentInitBlockReason: null,
                        isContentInitialized: false,
                    });
                    if (ctx) {
                        clearCancelledPlaylistInitializationLock(
                            ctx.playlistId
                        );
                    }

                    await runContentInitialization(true);
                },

                /**
                 * Saved lists show, the provider was out of reach, the network
                 * is back: asked again. It answers: the sections left without
                 * their lists load. Else nothing moves, where a retry would
                 * block the account, the lists shown included.
                 */
                async recheckPortal(): Promise<void> {
                    const portal = getPortalStore();
                    const ctx = getCredentialsFromStore();
                    if (
                        !ctx ||
                        !store.isContentInitialized() ||
                        portal.portalStatus?.() !== 'unavailable'
                    ) {
                        return;
                    }
                    await resetHostConnectivityGuard(
                        dataService,
                        ctx.credentials.serverUrl
                    );
                    if (
                        (await portal.checkPortalStatus?.()) === 'active' &&
                        !(await loadWaits(ctx.playlistId)) &&
                        getCredentialsFromStore()?.playlistId === ctx.playlistId
                    ) {
                        await runContentInitialization();
                    }
                },

                async cancelImport(): Promise<void> {
                    const activeImportSessionId = store.activeImportSessionId();
                    const activeImportOperationIds =
                        store.activeImportOperationIds();

                    if (!activeImportSessionId || store.isCancellingImport()) {
                        return;
                    }

                    activeImportAbortController?.abort();
                    patchState(store, {
                        isCancellingImport: true,
                        contentInitBlockReason: 'cancelled',
                        activeImportContentType: null,
                        activeImportCurrentCount: 0,
                        activeImportTotalCount: 0,
                        activeImportSessionId: null,
                    });
                    const ctx = getCredentialsFromStore();
                    if (ctx) {
                        setCancelledPlaylistInitializationLock(ctx.playlistId);
                    }

                    await xtreamApiService.cancelSession(activeImportSessionId);

                    await Promise.all(
                        activeImportOperationIds.map((operationId) =>
                            databaseService.cancelOperation(operationId)
                        )
                    );
                },

                /**
                 * Reload categories from database (visibility, "French only",
                 * daily refresh). A failed read keeps the lists on screen (once
                 * a type is ready, only another reload reads its categories),
                 * never rejects the promise, and is tried once more after
                 * RELOAD_RETRY_MS unless the account changed, is being
                 * deleted or the caller moved on (3R-RELECTURE-RATEE-VIDE-CATEGORIES).
                 * During the first load: returns, reloads once a load succeeds.
                 * @param shouldPublishArg asked after a failed read, before the
                 * second one and before the state patch; false drops the read
                 * (the caller moved on while it was in flight).
                 */
                async reloadCategories(
                    shouldPublishArg: () => boolean = () => true
                ): Promise<void> {
                    const ctx = getCredentialsFromStore();
                    if (!ctx) return;
                    if (
                        activeInitializationPromise &&
                        !store.isContentInitialized()
                    ) {
                        reloadAfterInitialization = true;
                        deferredPublishGuard = shouldPublishArg;
                        return;
                    }
                    const shouldPublish = publishWhileCurrent(
                        ctx.playlistId,
                        shouldPublishArg
                    );
                    // Read before the change: never shown over the new lists.
                    warmContentPrefetch = null;

                    const lists = await readWithOneRetry(
                        () =>
                            Promise.all([
                                dataSource.getCategories(
                                    ctx.playlistId,
                                    ctx.credentials,
                                    'live'
                                ),
                                dataSource.getCategories(
                                    ctx.playlistId,
                                    ctx.credentials,
                                    'vod'
                                ),
                                dataSource.getCategories(
                                    ctx.playlistId,
                                    ctx.credentials,
                                    'series'
                                ),
                            ]),
                        () =>
                            shouldPublish() &&
                            getCredentialsFromStore() !== null,
                        (error) =>
                            logger.error('Error reloading categories', error)
                    );
                    if (!lists || !shouldPublish()) return;
                    const [live, vod, series] = lists;
                    patchState(store, {
                        liveCategories: keepUnchangedRows(
                            store.liveCategories(),
                            live
                        ),
                        vodCategories: keepUnchangedRows(
                            store.vodCategories(),
                            vod
                        ),
                        vodCategoriesPlaylistId: ctx.playlistId,
                        serialCategories: keepUnchangedRows(
                            store.serialCategories(),
                            series
                        ),
                    });
                },

                /**
                 * Re-reads the already imported streams of each `ready` type
                 * from the data source cache without touching the import
                 * bookkeeping. Used by the reload deferred past the initial
                 * hydration, the daily refresh, "French only", the Firebase
                 * restore and the web catalog update. Rows read as they were
                 * stay the ones shown (keepUnchangedRows). A failed read keeps the
                 * type's rows on screen and its `ready` state, never rejects
                 * the promise, and is tried once more after
                 * RELOAD_RETRY_MS unless the account changed, is
                 * being deleted, the type left `ready` or the caller moved on
                 * (3R-RELECTURE-RATEE-VIDE-LISTES). An account being deleted
                 * stops the whole reload; a type no longer `ready` is skipped.
                 * @param shouldPublishArg asked after a failed read, before
                 * the second one and after each read; false drops that read
                 * and the types after it (the caller moved on while it was in
                 * flight).
                 */
                async reloadCachedContent(
                    shouldPublishArg: () => boolean = () => true
                ): Promise<void> {
                    const ctx = getCredentialsFromStore();
                    if (!ctx) {
                        return;
                    }
                    if (!store.isContentInitialized()) {
                        // The initial hydration is still publishing rows:
                        // withhold those and reload once it has settled.
                        reloadAfterInitialization = true;
                        deferredPublishGuard = shouldPublishArg;
                        return;
                    }
                    const shouldPublish = publishWhileCurrent(
                        ctx.playlistId,
                        shouldPublishArg
                    );
                    // Each type on its own, in turn, read once more after a
                    // failure (readWithOneRetry): a failing read neither skips
                    // the remaining types nor empties its own; a type whose
                    // two reads fail keeps its rows and stays `ready`. Its
                    // state is read live: sent back to loading meanwhile (the
                    // account reopened, retried or hydrated again), it is left
                    // to that load.
                    const isReady = (type: ContentType): boolean =>
                        store.contentLoadStateByType()[type] === 'ready';
                    for (const type of importTypes) {
                        if (!isReady(type)) continue;
                        const rows = await readWithOneRetry(
                            () =>
                                dataSource.getContent(
                                    ctx.playlistId,
                                    ctx.credentials,
                                    toStreamType(type)
                                ),
                            () =>
                                shouldPublish() &&
                                getCredentialsFromStore() !== null &&
                                isReady(type),
                            (error) =>
                                logger.error(STREAM_RELOAD_ERRORS[type], error)
                        );
                        // Moved on, or account leaving: drop this read, stop.
                        if (
                            !shouldPublish() ||
                            getCredentialsFromStore() === null
                        )
                            return;
                        if (!rows || !isReady(type)) continue;
                        if (type === 'live') {
                            const live = keepUnchangedRows(
                                store.liveStreams(),
                                rows as XtreamLiveStream[]
                            );
                            patchState(store, { liveStreams: live });
                            readChannelNamesAhead(live);
                        } else if (type === 'vod') {
                            patchState(store, {
                                vodStreams: keepUnchangedRows(
                                    store.vodStreams(),
                                    rows as XtreamVodStream[]
                                ),
                                vodStreamsPlaylistId: ctx.playlistId,
                            });
                            workOutRowsAhead('movie', store.vodStreams());
                        } else {
                            patchState(store, {
                                serialStreams: keepUnchangedRows(
                                    store.serialStreams(),
                                    rows as XtreamSerieItem[]
                                ),
                                serialStreamsPlaylistId: ctx.playlistId,
                            });
                            workOutRowsAhead('series', store.serialStreams());
                        }
                    }
                },

                /**
                 * Update import progress
                 */
                setImportProgress(count: number, total?: number): void {
                    const updates: Partial<ContentState> = {
                        importCount: count,
                    };
                    if (total !== undefined) {
                        updates.itemsToImport = total;
                    }
                    patchState(store, updates);
                },

                /**
                 * Reset content state
                 */
                resetContent(): void {
                    activeImportAbortController?.abort();
                    cachedHydrationGeneration += 1;
                    activeCachedHydrationPromises.clear();
                    warmContentPrefetch = null;
                    shownWarm = null;
                    typesLoadedBeforeFailure = null;
                    missingLists.clear();
                    patchState(store, initialContentState);
                },
            };

            return methods;
        }),

        // The network back, the lists still missing are asked again.
        withHooks((store) => ({
            onInit() {
                if (typeof window !== 'undefined') askCatalogAfterReturn(store);
            },
        }))
    );
}
