import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { NavigationEnd, NavigationStart, Router } from '@angular/router';
import { Subject } from 'rxjs';
import { PlaylistContextFacade } from '@iptvnator/playlist/shared/util';
import { PORTAL_SHEET_PREFETCH } from '@iptvnator/portal/shared/util';
import {
    PortalStatusType,
    XtreamContentInitBlockReason,
    XtreamPlaylistData,
    XtreamSheetPrefetch,
    XtreamStore,
} from '@iptvnator/portal/xtream/data-access';
import { SourceActivityService } from '@iptvnator/services';
import { PlaylistMeta } from '@iptvnator/shared/interfaces';
import {
    provideXtreamWorkspaceRouteSession,
    XtreamWorkspaceRouteSession,
} from './xtream-workspace-route-session.service';

// C145 d2 (Hugo, 25 Nov 2026 at 21:00: « C145 fait le meilleur possible
// ect »): every card of the Xtream workspace asks its sheet ahead.
it("gives the Xtream workspace's cards their sheet asker", () => {
    expect(provideXtreamWorkspaceRouteSession()).toContainEqual({
        provide: PORTAL_SHEET_PREFETCH,
        useExisting: XtreamSheetPrefetch,
    });
});

const PLAYLIST_ID = 'playlist-1';
const NEXT_PLAYLIST_ID = 'playlist-2';
const ACTIVE_PLAYLIST: PlaylistMeta = {
    _id: PLAYLIST_ID,
    filename: 'xtream.m3u',
    password: 'secret',
    serverUrl: 'http://localhost:3211',
    title: 'Test Xtream',
    username: 'user1',
} as PlaylistMeta;
const UPDATED_ACTIVE_PLAYLIST: PlaylistMeta = {
    ...ACTIVE_PLAYLIST,
    serverUrl: 'http://localhost:65530',
} as PlaylistMeta;

const XTREAM_PLAYLIST: XtreamPlaylistData = {
    id: PLAYLIST_ID,
    name: 'Test Xtream',
    title: 'Test Xtream',
    serverUrl: 'http://localhost:3211',
    username: 'user1',
    password: 'secret',
    type: 'xtream',
};
const XTREAM_PLAYLIST_WITH_NULL_OPTIONALS = {
    ...XTREAM_PLAYLIST,
    origin: null,
    referrer: null,
    userAgent: null,
} as unknown as XtreamPlaylistData;
type CachedScope = 'live' | 'vod' | 'series' | 'search';

async function flushEffects(): Promise<void> {
    for (let index = 0; index < 6; index += 1) {
        await Promise.resolve();
    }
}

function getXtreamSectionFromUrl(url: string): string | null {
    const match = url.match(/^\/workspace\/xtreams\/[^/]+\/([^/?]+)(?:[/?]|$)/);

    return match?.[1] ?? null;
}

function createDeferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (reason?: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });

    return { promise, resolve, reject };
}

describe('XtreamWorkspaceRouteSession', () => {
    const routerEvents = new Subject<NavigationEnd | NavigationStart>();
    const routeProvider = signal<'xtreams' | null>('xtreams');
    const routePlaylistId = signal<string | null>(PLAYLIST_ID);
    const activePlaylist = signal<PlaylistMeta | null>(ACTIVE_PLAYLIST);
    const currentPlaylist = signal<XtreamPlaylistData | null>(XTREAM_PLAYLIST);
    const playlistId = signal<string | null>(PLAYLIST_ID);
    const portalStatus = signal<PortalStatusType>('active');
    const selectedContentType = signal<'live' | 'vod' | 'series'>('vod');
    const selectedCategoryId = signal<number | null>(null);
    const isContentInitialized = signal(false);
    const contentLoadStateByType = signal<
        Record<
            'live' | 'vod' | 'series',
            'idle' | 'loading' | 'ready' | 'error'
        >
    >({
        live: 'idle',
        vod: 'idle',
        series: 'idle',
    });
    const contentInitBlockReason = signal<XtreamContentInitBlockReason | null>(
        null
    );
    let hasUsableOfflineCache = false;

    const playlistContext = {
        routeProvider,
        routePlaylistId,
        activePlaylist,
        syncFromUrl: jest.fn(),
    };

    const xtreamStore = {
        currentPlaylist,
        playlistId,
        portalStatus,
        resetStore: jest.fn((nextPlaylistId?: string) => {
            playlistId.set(nextPlaylistId ?? null);
            currentPlaylist.set(null);
            selectedContentType.set('vod');
            isContentInitialized.set(false);
            contentLoadStateByType.set({
                live: 'idle',
                vod: 'idle',
                series: 'idle',
            });
        }),
        setCurrentPlaylist: jest.fn((playlist: XtreamPlaylistData | null) => {
            currentPlaylist.set(playlist);
        }),
        reconcilePendingRestoreBlock: jest.fn().mockReturnValue(false),
        fetchXtreamPlaylist: jest.fn().mockResolvedValue(undefined),
        checkPortalStatus: jest.fn(),
        hasUsableOfflineCache: jest.fn().mockImplementation(async () => {
            return hasUsableOfflineCache;
        }),
        isCachedContentScopeReady: jest.fn(
            (scope?: CachedScope | null): boolean => {
                const loadStates = contentLoadStateByType();
                if (scope === 'live' || scope === 'vod' || scope === 'series') {
                    return loadStates[scope] === 'ready';
                }

                return (
                    loadStates.live === 'ready' &&
                    loadStates.vod === 'ready' &&
                    loadStates.series === 'ready'
                );
            }
        ),
        isContentInitialized,
        contentLoadStateByType,
        contentInitBlockReason,
        initializeContent: jest.fn().mockImplementation(async () => {
            isContentInitialized.set(true);
            contentLoadStateByType.set({
                live: 'ready',
                vod: 'ready',
                series: 'ready',
            });
        }),
        hydrateCachedContent: jest
            .fn()
            .mockImplementation(async (scope?: CachedScope | null) => {
                isContentInitialized.set(true);
                contentInitBlockReason.set(null);
                if (scope === 'live' || scope === 'vod' || scope === 'series') {
                    contentLoadStateByType.update((state) => ({
                        ...state,
                        [scope]: 'ready',
                    }));
                } else {
                    contentLoadStateByType.set({
                        live: 'ready',
                        vod: 'ready',
                        series: 'ready',
                    });
                }
            }),
        prepareContentLoading: jest.fn((scope?: CachedScope | null) => {
            isContentInitialized.set(false);
            if (scope === 'live' || scope === 'vod' || scope === 'series') {
                contentLoadStateByType.update((state) => ({
                    ...state,
                    [scope]: 'loading',
                }));
            } else {
                contentLoadStateByType.set({
                    live: 'loading',
                    vod: 'loading',
                    series: 'loading',
                });
            }
        }),
        setSelectedContentType: jest.fn((type: 'live' | 'vod' | 'series') => {
            selectedContentType.set(type);
        }),
        setSelectedCategory: jest.fn((categoryId: number | null) => {
            selectedCategoryId.set(categoryId);
        }),
        setContentInitBlockReason: jest.fn(
            (reason: XtreamContentInitBlockReason | null) => {
                contentInitBlockReason.set(reason);
            }
        ),
        setOpenScope: jest.fn(),
        prefetchWarmContent: jest.fn().mockResolvedValue(undefined),
        publishWarmContent: jest.fn().mockResolvedValue(undefined),
        releaseWarmContentPrefetch: jest.fn(),
        restoreKeptSheets: jest.fn(),
        vodStreams: signal<object[]>([]),
        serialStreams: signal<object[]>([]),
    };

    const router = {
        url: `/workspace/xtreams/${PLAYLIST_ID}/vod`,
        events: routerEvents.asObservable(),
    };

    beforeEach(async () => {
        router.url = `/workspace/xtreams/${PLAYLIST_ID}/vod`;
        routeProvider.set('xtreams');
        routePlaylistId.set(PLAYLIST_ID);
        activePlaylist.set(ACTIVE_PLAYLIST);
        currentPlaylist.set(null);
        playlistId.set(null);
        portalStatus.set('active');
        selectedContentType.set('vod');
        selectedCategoryId.set(null);
        isContentInitialized.set(false);
        contentLoadStateByType.set({
            live: 'idle',
            vod: 'idle',
            series: 'idle',
        });
        contentInitBlockReason.set(null);
        hasUsableOfflineCache = false;

        playlistContext.syncFromUrl.mockImplementation((url: string) => ({
            inWorkspace: true,
            provider: 'xtreams',
            playlistId: PLAYLIST_ID,
            section: getXtreamSectionFromUrl(url) as
                'favorites' | 'live' | 'search' | 'series' | 'vod' | null,
        }));

        xtreamStore.resetStore.mockClear();
        xtreamStore.setCurrentPlaylist.mockClear();
        xtreamStore.reconcilePendingRestoreBlock.mockClear();
        xtreamStore.fetchXtreamPlaylist.mockClear();
        xtreamStore.checkPortalStatus.mockReset();
        xtreamStore.hasUsableOfflineCache.mockClear();
        xtreamStore.isCachedContentScopeReady.mockClear();
        xtreamStore.initializeContent.mockClear();
        xtreamStore.hydrateCachedContent.mockClear();
        xtreamStore.prepareContentLoading.mockClear();
        xtreamStore.setSelectedContentType.mockClear();
        xtreamStore.setOpenScope.mockClear();
        xtreamStore.setSelectedCategory.mockClear();
        xtreamStore.setContentInitBlockReason.mockClear();
        xtreamStore.prefetchWarmContent
            .mockReset()
            .mockResolvedValue(undefined);
        xtreamStore.publishWarmContent.mockReset().mockResolvedValue(undefined);
        xtreamStore.releaseWarmContentPrefetch.mockClear();
        xtreamStore.restoreKeptSheets.mockClear();
        xtreamStore.vodStreams.set([]);
        xtreamStore.serialStreams.set([]);

        await TestBed.configureTestingModule({
            providers: [
                XtreamWorkspaceRouteSession,
                {
                    provide: PlaylistContextFacade,
                    useValue: playlistContext,
                },
                {
                    provide: Router,
                    useValue: router,
                },
                {
                    provide: XtreamStore,
                    useValue: xtreamStore,
                },
            ],
        });
    });

    it('initializes content for active import-driven routes', async () => {
        xtreamStore.checkPortalStatus.mockImplementation(async () => {
            portalStatus.set('active');
            return 'active';
        });

        TestBed.inject(XtreamWorkspaceRouteSession);
        await flushEffects();

        expect(xtreamStore.checkPortalStatus).toHaveBeenCalled();
        expect(xtreamStore.setContentInitBlockReason).toHaveBeenCalledWith(
            null
        );
        expect(xtreamStore.setSelectedContentType).toHaveBeenCalledWith('vod');
        expect(xtreamStore.prepareContentLoading).toHaveBeenCalledWith('vod');
        expect(xtreamStore.initializeContent).toHaveBeenCalled();
    });

    // A warm playlist's saved catalogs are read while the provider answers
    // its status (fenêtre 4, 21 nov. 2026: Nouveautés waited ~165 ms for the
    // provider before reading anything, on Hugo's profile; that page left
    // with R3, and the account's search reads the same whole-account scope).
    // The open page's own shows once read (5-FILMS-F3); the path chosen after
    // the status publishes the others.
    it('reads the route scope ahead while the provider status is pending', async () => {
        router.url = `/workspace/xtreams/${PLAYLIST_ID}/search`;
        const status = createDeferred<PortalStatusType>();
        xtreamStore.checkPortalStatus.mockImplementation(() => status.promise);

        TestBed.inject(XtreamWorkspaceRouteSession);
        await flushEffects();

        expect(xtreamStore.prefetchWarmContent).toHaveBeenCalledWith('search');
        expect(xtreamStore.publishWarmContent).toHaveBeenCalledTimes(1);
        expect(xtreamStore.initializeContent).not.toHaveBeenCalled();
        expect(xtreamStore.releaseWarmContentPrefetch).not.toHaveBeenCalled();

        portalStatus.set('active');
        status.resolve('active');
        await flushEffects();
        await flushEffects();

        expect(xtreamStore.initializeContent).toHaveBeenCalledTimes(1);
        expect(xtreamStore.releaseWarmContentPrefetch).toHaveBeenCalled();
        expect(
            xtreamStore.releaseWarmContentPrefetch.mock.invocationCallOrder[0]
        ).toBeGreaterThan(
            xtreamStore.initializeContent.mock.invocationCallOrder[0]
        );
    });

    // 5-COMPTE-1RE-PAGE-SANS-ATTENDRE-LA-BASE-F7: both waited for the
    // account's row, which the route already knew.
    it("asks the provider and the catalog while the account's row is read", async () => {
        const row = createDeferred<void>();
        xtreamStore.fetchXtreamPlaylist.mockReturnValueOnce(row.promise);
        xtreamStore.checkPortalStatus.mockImplementation(async () => {
            portalStatus.set('active');
            return 'active';
        });

        TestBed.inject(XtreamWorkspaceRouteSession);
        await flushEffects();

        expect(xtreamStore.checkPortalStatus).toHaveBeenCalledTimes(1);
        expect(xtreamStore.prefetchWarmContent).toHaveBeenCalledWith('vod');
        expect(xtreamStore.publishWarmContent).toHaveBeenCalledTimes(1);
        expect(xtreamStore.initializeContent).not.toHaveBeenCalled();

        row.resolve();
        await flushEffects();
        await flushEffects();

        expect(xtreamStore.checkPortalStatus).toHaveBeenCalledTimes(1);
        expect(xtreamStore.initializeContent).toHaveBeenCalledTimes(1);
    });

    it('asks the provider again when the row names another connection', async () => {
        xtreamStore.fetchXtreamPlaylist.mockImplementationOnce(async () => {
            currentPlaylist.set({
                ...XTREAM_PLAYLIST,
                serverUrl: 'http://localhost:65530',
            });
        });
        const asked: (string | undefined)[] = [];
        xtreamStore.checkPortalStatus.mockImplementation(async () => {
            asked.push(currentPlaylist()?.serverUrl);
            const status = asked.length === 1 ? 'unavailable' : 'active';
            await Promise.resolve();
            portalStatus.set(status);
            return status;
        });

        TestBed.inject(XtreamWorkspaceRouteSession);
        await flushEffects();
        await flushEffects();

        expect(asked[asked.length - 1]).toBe('http://localhost:65530');
        expect(asked).toHaveLength(2);
        expect(xtreamStore.initializeContent).toHaveBeenCalledTimes(1);
    });

    // C145 d1 (Hugo, 25 Nov 2026 at 21:00): the store's initialize() is not
    // the app's path — the sheets kept on disk are read back once the
    // route's sync, and the catalog it awaits, settle; never before.
    it('reads the sheets kept on disk back after the catalog', async () => {
        const status = createDeferred<PortalStatusType>();
        xtreamStore.checkPortalStatus.mockImplementation(() => status.promise);

        TestBed.inject(XtreamWorkspaceRouteSession);
        await flushEffects();
        expect(xtreamStore.restoreKeptSheets).not.toHaveBeenCalled();

        portalStatus.set('active');
        status.resolve('active');
        await flushEffects();
        await flushEffects();

        expect(xtreamStore.restoreKeptSheets).toHaveBeenCalledTimes(1);
        expect(
            xtreamStore.restoreKeptSheets.mock.invocationCallOrder[0]
        ).toBeGreaterThan(
            xtreamStore.initializeContent.mock.invocationCallOrder[0]
        );
    });

    // C145 d (26 Nov 2026): a sheet opened with its TMDB part matched its
    // Similar rail against the whole catalog before its first image (41 ms,
    // traced on Hugo's provider): each catalog's titles are normalized when
    // the app is idle, and a new catalog again. On a faked clock: a loaded
    // machine spent the real 8 ms slices, and the 40 ms left to them, before
    // the first title (twice on 22 Dec 2026).
    it('normalizes the catalogs titles when the app is idle', () => {
        const reads = { movie: 0, series: 0, reloaded: 0 };
        const row = (id: number, title: string, count: keyof typeof reads) => ({
            stream_id: id,
            category_id: '5',
            get name() {
                reads[count] += 1;
                return title;
            },
        });
        xtreamStore.checkPortalStatus.mockImplementation(async () => 'active');

        jest.useFakeTimers();
        try {
            TestBed.inject(XtreamWorkspaceRouteSession);
            xtreamStore.vodStreams.set([row(1, 'Heat', 'movie')]);
            xtreamStore.serialStreams.set([row(2, 'Dark', 'series')]);
            TestBed.tick();
            expect(reads).toEqual({ movie: 0, series: 0, reloaded: 0 });

            jest.advanceTimersByTime(40);
            expect(reads).toEqual({ movie: 1, series: 1, reloaded: 0 });

            xtreamStore.vodStreams.set([row(3, 'Alien', 'reloaded')]);
            TestBed.tick();
            expect(reads).toEqual({ movie: 1, series: 1, reloaded: 0 });

            jest.advanceTimersByTime(40);
            expect(reads).toEqual({ movie: 1, series: 1, reloaded: 1 });
        } finally {
            jest.useRealTimers();
        }
    });

    it('lets a failed read-ahead change nothing', async () => {
        xtreamStore.prefetchWarmContent.mockRejectedValueOnce(
            new Error('database closed')
        );
        xtreamStore.checkPortalStatus.mockImplementation(async () => {
            portalStatus.set('active');
            return 'active';
        });

        TestBed.inject(XtreamWorkspaceRouteSession);
        await flushEffects();

        expect(xtreamStore.prefetchWarmContent).toHaveBeenCalledWith('vod');
        expect(xtreamStore.publishWarmContent).not.toHaveBeenCalled();
        expect(xtreamStore.initializeContent).toHaveBeenCalledTimes(1);
    });

    it('reads nothing ahead for a section that loads no catalog', async () => {
        router.url = `/workspace/xtreams/${PLAYLIST_ID}/favorites`;
        xtreamStore.checkPortalStatus.mockImplementation(async () => {
            portalStatus.set('active');
            return 'active';
        });

        TestBed.inject(XtreamWorkspaceRouteSession);
        await flushEffects();

        expect(xtreamStore.checkPortalStatus).toHaveBeenCalled();
        expect(xtreamStore.prefetchWarmContent).not.toHaveBeenCalled();
    });

    it('holds the routed source busy until the import it awaits settles', async () => {
        xtreamStore.checkPortalStatus.mockImplementation(async () => {
            portalStatus.set('active');
            return 'active';
        });
        const importDone = createDeferred<void>();
        xtreamStore.initializeContent.mockImplementationOnce(
            () => importDone.promise
        );
        const activity = TestBed.inject(SourceActivityService);

        TestBed.inject(XtreamWorkspaceRouteSession);
        // Taken at once, before any await: a refresh's own hold ends when
        // its navigation does, and nothing may find the source idle then.
        expect(activity.isBusy(PLAYLIST_ID)).toBe(true);
        await flushEffects();
        expect(xtreamStore.initializeContent).toHaveBeenCalled();
        expect(activity.isBusy(PLAYLIST_ID)).toBe(true);

        importDone.resolve();
        await flushEffects();
        expect(activity.isBusy(PLAYLIST_ID)).toBe(false);
    });

    it('applies an idle section navigation before its categories can be opened', async () => {
        currentPlaylist.set(XTREAM_PLAYLIST);
        playlistId.set(PLAYLIST_ID);
        isContentInitialized.set(true);
        contentLoadStateByType.set({
            live: 'ready',
            vod: 'ready',
            series: 'ready',
        });
        TestBed.inject(XtreamWorkspaceRouteSession);
        await flushEffects();
        router.url = `/workspace/xtreams/${PLAYLIST_ID}/live`;
        routerEvents.next(new NavigationEnd(1, router.url, router.url));
        expect(selectedContentType()).toBe('live');
        expect(xtreamStore.resetStore).not.toHaveBeenCalled();
    });

    // 3R-ONGLET-PENDANT-SYNCHRO-FILMS-SOUS-SERIES-F5 (20 Dec 2026): films
    // stayed under « Séries », and a film clicked there asked the provider
    // for a series by the film's id (pwa-detail-overscroll.e2e.ts, a 404).
    describe('a section opened while the account still syncs', () => {
        const openSection = (path: string) => {
            router.url = `/workspace/xtreams/${path}`;
            routerEvents.next(new NavigationEnd(1, router.url, router.url));
            TestBed.tick();
        };
        const setStates = (
            live: 'idle' | 'loading' | 'ready',
            vod: 'idle' | 'loading' | 'ready',
            series: 'idle' | 'loading' | 'ready'
        ) => contentLoadStateByType.set({ live, vod, series });
        const startLoading = async () => {
            xtreamStore.checkPortalStatus.mockResolvedValue('active');
            const loaded = createDeferred<void>();
            xtreamStore.initializeContent.mockImplementationOnce(
                () => loaded.promise
            );
            TestBed.inject(XtreamWorkspaceRouteSession);
            await flushEffects();
            expect(xtreamStore.initializeContent).toHaveBeenCalledTimes(1);
            return loaded;
        };

        it('shows its own titles, or their loading, before the load ends', async () => {
            const loaded = await startLoading();
            setStates('ready', 'ready', 'loading');

            openSection(`${PLAYLIST_ID}/series/7`);
            expect(selectedContentType()).toBe('series');
            expect(selectedCategoryId()).toBe(7);
            expect(xtreamStore.initializeContent).toHaveBeenCalledTimes(1);

            loaded.resolve();
            await flushEffects();
            expect(selectedContentType()).toBe('series');
            expect(selectedCategoryId()).toBe(7);
        });

        it('waits for a section not asked yet, never drawn as an empty list', async () => {
            await startLoading();
            setStates('idle', 'loading', 'idle');
            openSection(`${PLAYLIST_ID}/series`);
            expect(selectedContentType()).toBe('vod');

            setStates('loading', 'loading', 'loading');
            TestBed.tick();
            expect(selectedContentType()).toBe('series');
        });

        it("leaves another account's section to its own turn", async () => {
            await startLoading();
            setStates('ready', 'ready', 'ready');
            openSection(`${NEXT_PLAYLIST_ID}/series`);
            expect(selectedContentType()).toBe('vod');
        });

        it('shows it while the source is busy elsewhere, and resets nothing', async () => {
            currentPlaylist.set(XTREAM_PLAYLIST);
            playlistId.set(PLAYLIST_ID);
            isContentInitialized.set(true);
            setStates('ready', 'ready', 'ready');
            TestBed.inject(XtreamWorkspaceRouteSession);
            // Its own first sync, done before the source gets busy.
            TestBed.tick();
            await flushEffects();
            const finishEdit = TestBed.inject(SourceActivityService).begin([
                PLAYLIST_ID,
            ]);

            openSection(`${PLAYLIST_ID}/series`);
            expect(selectedContentType()).toBe('series');
            expect(xtreamStore.resetStore).not.toHaveBeenCalled();
            finishEdit();
        });
    });

    it('waits for an active catalog edit before resetting the route and uses the latest section', async () => {
        xtreamStore.checkPortalStatus.mockResolvedValue('active');
        const activity = TestBed.inject(SourceActivityService);
        const finishEdit = activity.begin([PLAYLIST_ID]);
        TestBed.inject(XtreamWorkspaceRouteSession);
        await flushEffects();
        expect(xtreamStore.resetStore).not.toHaveBeenCalled();
        expect(xtreamStore.initializeContent).not.toHaveBeenCalled();
        expect(xtreamStore.setOpenScope).toHaveBeenLastCalledWith('vod');

        // Each page is told at once, still waiting: the load on its way fills
        // it first (idea 111). One without lists is none of them.
        for (const [section, scope] of [
            ['search', 'search'],
            ['favorites', null],
            ['live', 'live'],
        ] as const) {
            router.url = `/workspace/xtreams/${PLAYLIST_ID}/${section}`;
            routerEvents.next(new NavigationEnd(1, router.url, router.url));
            expect(xtreamStore.setOpenScope).toHaveBeenLastCalledWith(scope);
        }
        expect(xtreamStore.setSelectedContentType).not.toHaveBeenCalled();
        finishEdit();
        await flushEffects();
        await flushEffects();
        expect(xtreamStore.resetStore).toHaveBeenCalledTimes(1);
        expect(xtreamStore.setSelectedContentType).toHaveBeenLastCalledWith(
            'live'
        );
        expect(xtreamStore.initializeContent).toHaveBeenCalledTimes(1);
        await flushEffects();
        expect(activity.isBusy(PLAYLIST_ID)).toBe(false);
    });

    it('marks the routed section loading before status checks complete during playlist switches', async () => {
        const portalStatusCheck = createDeferred<PortalStatusType>();
        xtreamStore.checkPortalStatus.mockReturnValue(
            portalStatusCheck.promise
        );

        TestBed.inject(XtreamWorkspaceRouteSession);
        await flushEffects();

        expect(xtreamStore.resetStore).toHaveBeenCalledWith(PLAYLIST_ID);
        expect(xtreamStore.prepareContentLoading).toHaveBeenCalledWith('vod');
        expect(contentLoadStateByType().vod).toBe('loading');
        expect(xtreamStore.initializeContent).not.toHaveBeenCalled();

        portalStatus.set('active');
        portalStatusCheck.resolve('active');
        await flushEffects();

        expect(xtreamStore.initializeContent).toHaveBeenCalled();
    });

    it('prepares loading on navigation start when switching Xtream playlists', async () => {
        currentPlaylist.set(XTREAM_PLAYLIST);
        playlistId.set(PLAYLIST_ID);
        isContentInitialized.set(true);
        contentLoadStateByType.set({
            live: 'ready',
            vod: 'ready',
            series: 'ready',
        });

        TestBed.inject(XtreamWorkspaceRouteSession);
        await flushEffects();
        xtreamStore.prepareContentLoading.mockClear();

        routerEvents.next(
            new NavigationStart(
                1,
                `/workspace/xtreams/${NEXT_PLAYLIST_ID}/live`
            )
        );

        expect(xtreamStore.prepareContentLoading).toHaveBeenCalledWith('live');
        expect(contentLoadStateByType().live).toBe('loading');
    });

    it('does not prepare loading on navigation start for category changes in the current playlist', async () => {
        currentPlaylist.set(XTREAM_PLAYLIST);
        playlistId.set(PLAYLIST_ID);
        isContentInitialized.set(true);
        contentLoadStateByType.set({
            live: 'ready',
            vod: 'ready',
            series: 'ready',
        });

        TestBed.inject(XtreamWorkspaceRouteSession);
        await flushEffects();
        xtreamStore.prepareContentLoading.mockClear();

        routerEvents.next(
            new NavigationStart(1, `/workspace/xtreams/${PLAYLIST_ID}/vod/202`)
        );

        expect(xtreamStore.prepareContentLoading).not.toHaveBeenCalled();
        expect(contentLoadStateByType().vod).toBe('ready');
    });

    it('reapplies a live route section after resetStore restores the default selection', async () => {
        router.url = `/workspace/xtreams/${PLAYLIST_ID}/live`;
        xtreamStore.checkPortalStatus.mockImplementation(async () => {
            portalStatus.set('active');
            return 'active';
        });

        TestBed.inject(XtreamWorkspaceRouteSession);
        await flushEffects();

        expect(xtreamStore.resetStore).toHaveBeenCalledWith(PLAYLIST_ID);
        expect(
            xtreamStore.reconcilePendingRestoreBlock.mock.invocationCallOrder[0]
        ).toBeGreaterThan(
            xtreamStore.setCurrentPlaylist.mock.invocationCallOrder[0]
        );
        expect(
            xtreamStore.reconcilePendingRestoreBlock.mock.invocationCallOrder[0]
        ).toBeLessThan(
            xtreamStore.fetchXtreamPlaylist.mock.invocationCallOrder[0]
        );
        expect(xtreamStore.setSelectedContentType).toHaveBeenCalledWith('live');
        expect(xtreamStore.prepareContentLoading).toHaveBeenCalledWith('live');
        expect(selectedContentType()).toBe('live');
        expect(
            xtreamStore.setSelectedContentType.mock.invocationCallOrder[0]
        ).toBeGreaterThan(xtreamStore.resetStore.mock.invocationCallOrder[0]);
    });

    it('does not bootstrap again when the store already holds the active playlist', async () => {
        router.url = `/workspace/xtreams/${PLAYLIST_ID}/vod/101`;
        currentPlaylist.set(XTREAM_PLAYLIST);
        playlistId.set(PLAYLIST_ID);
        isContentInitialized.set(true);
        contentLoadStateByType.set({
            live: 'ready',
            vod: 'ready',
            series: 'ready',
        });

        TestBed.inject(XtreamWorkspaceRouteSession);
        await flushEffects();

        expect(xtreamStore.setSelectedContentType).toHaveBeenCalledWith('vod');
        expect(xtreamStore.setSelectedCategory).toHaveBeenCalledWith(101);
        expect(xtreamStore.resetStore).not.toHaveBeenCalled();
        expect(xtreamStore.fetchXtreamPlaylist).not.toHaveBeenCalled();
        expect(xtreamStore.checkPortalStatus).not.toHaveBeenCalled();
        expect(xtreamStore.initializeContent).not.toHaveBeenCalled();
    });

    it('updates the active source name without reloading its session or catalog', async () => {
        activePlaylist.set({
            ...ACTIVE_PLAYLIST,
            title: 'Renamed on another device',
        });
        currentPlaylist.set(XTREAM_PLAYLIST);
        playlistId.set(PLAYLIST_ID);
        isContentInitialized.set(true);
        contentLoadStateByType.set({
            live: 'ready',
            vod: 'ready',
            series: 'ready',
        });
        TestBed.inject(XtreamWorkspaceRouteSession);
        await flushEffects();
        expect(currentPlaylist()?.name).toBe('Renamed on another device');
        expect(currentPlaylist()?.title).toBe('Renamed on another device');
        expect(xtreamStore.resetStore).not.toHaveBeenCalled();
        expect(xtreamStore.fetchXtreamPlaylist).not.toHaveBeenCalled();
        expect(xtreamStore.checkPortalStatus).not.toHaveBeenCalled();
        expect(xtreamStore.initializeContent).not.toHaveBeenCalled();
    });

    it('does not treat blank and null Xtream connection metadata as a playlist change', async () => {
        router.url = `/workspace/xtreams/${PLAYLIST_ID}/vod/101`;
        activePlaylist.set({
            ...ACTIVE_PLAYLIST,
            origin: '',
            referrer: '',
            userAgent: '',
        } as PlaylistMeta);
        currentPlaylist.set(XTREAM_PLAYLIST_WITH_NULL_OPTIONALS);
        playlistId.set(PLAYLIST_ID);
        isContentInitialized.set(true);
        contentLoadStateByType.set({
            live: 'ready',
            vod: 'ready',
            series: 'ready',
        });

        TestBed.inject(XtreamWorkspaceRouteSession);
        await flushEffects();

        expect(xtreamStore.resetStore).not.toHaveBeenCalled();
        expect(xtreamStore.fetchXtreamPlaylist).not.toHaveBeenCalled();
        expect(xtreamStore.checkPortalStatus).not.toHaveBeenCalled();
        expect(xtreamStore.initializeContent).not.toHaveBeenCalled();
    });

    it('does not reinitialize content when switching categories in an initialized playlist', async () => {
        router.url = `/workspace/xtreams/${PLAYLIST_ID}/vod/101`;
        xtreamStore.checkPortalStatus.mockImplementation(async () => {
            portalStatus.set('active');
            return 'active';
        });

        TestBed.inject(XtreamWorkspaceRouteSession);
        await flushEffects();
        await flushEffects();

        expect(isContentInitialized()).toBe(true);

        xtreamStore.resetStore.mockClear();
        xtreamStore.fetchXtreamPlaylist.mockClear();
        xtreamStore.checkPortalStatus.mockClear();
        xtreamStore.initializeContent.mockClear();
        xtreamStore.setSelectedContentType.mockClear();
        xtreamStore.setSelectedCategory.mockClear();

        router.url = `/workspace/xtreams/${PLAYLIST_ID}/vod/202`;
        routerEvents.next(new NavigationEnd(1, router.url, router.url));
        await flushEffects();

        expect(xtreamStore.setSelectedContentType).toHaveBeenCalledWith('vod');
        expect(xtreamStore.setSelectedCategory).toHaveBeenCalledWith(202);
        expect(selectedCategoryId()).toBe(202);
        expect(xtreamStore.resetStore).not.toHaveBeenCalled();
        expect(xtreamStore.fetchXtreamPlaylist).not.toHaveBeenCalled();
        expect(xtreamStore.checkPortalStatus).not.toHaveBeenCalled();
        expect(xtreamStore.initializeContent).not.toHaveBeenCalled();
    });

    it('preserves the selected live category during query-only search navigation', async () => {
        router.url = `/workspace/xtreams/${PLAYLIST_ID}/live`;
        currentPlaylist.set(XTREAM_PLAYLIST);
        playlistId.set(PLAYLIST_ID);
        isContentInitialized.set(true);
        contentLoadStateByType.set({
            live: 'ready',
            vod: 'ready',
            series: 'ready',
        });

        TestBed.inject(XtreamWorkspaceRouteSession);
        await flushEffects();

        selectedCategoryId.set(101);
        xtreamStore.setSelectedCategory.mockClear();

        router.url = `/workspace/xtreams/${PLAYLIST_ID}/live?q=world`;
        routerEvents.next(new NavigationEnd(1, router.url, router.url));
        await flushEffects();

        expect(xtreamStore.setSelectedCategory).not.toHaveBeenCalledWith(null);
        expect(selectedCategoryId()).toBe(101);
    });

    // Not initialized: films kept beside Séries that failed. Hydrating them
    // would lift the error that asks Séries again once the network is back.
    it.each([
        ['', true],
        [' beside a failed one', false],
    ])(
        'does not rehydrate cached offline content when switching categories in a ready section%s',
        async (_beside, initialized) => {
            router.url = `/workspace/xtreams/${PLAYLIST_ID}/vod/101`;
            currentPlaylist.set(XTREAM_PLAYLIST);
            playlistId.set(PLAYLIST_ID);
            portalStatus.set('unavailable');
            isContentInitialized.set(initialized);
            contentLoadStateByType.set({
                live: 'idle',
                vod: 'ready',
                series: 'idle',
            });

            TestBed.inject(XtreamWorkspaceRouteSession);
            await flushEffects();

            expect(xtreamStore.setSelectedContentType).toHaveBeenCalledWith(
                'vod'
            );
            expect(xtreamStore.setSelectedCategory).toHaveBeenCalledWith(101);
            expect(selectedCategoryId()).toBe(101);
            expect(xtreamStore.hasUsableOfflineCache).not.toHaveBeenCalled();
            expect(xtreamStore.hydrateCachedContent).not.toHaveBeenCalled();
            expect(xtreamStore.initializeContent).not.toHaveBeenCalled();
        }
    );

    it('hydrates an offline cached type once and skips later category hydrations', async () => {
        router.url = `/workspace/xtreams/${PLAYLIST_ID}/series`;
        currentPlaylist.set(XTREAM_PLAYLIST);
        playlistId.set(PLAYLIST_ID);
        portalStatus.set('unavailable');
        isContentInitialized.set(true);
        hasUsableOfflineCache = true;
        contentLoadStateByType.set({
            live: 'idle',
            vod: 'ready',
            series: 'idle',
        });

        TestBed.inject(XtreamWorkspaceRouteSession);
        await flushEffects();

        expect(xtreamStore.hasUsableOfflineCache).toHaveBeenCalledWith(
            'series'
        );
        expect(xtreamStore.hydrateCachedContent).toHaveBeenCalledWith('series');
        expect(contentLoadStateByType().series).toBe('ready');

        xtreamStore.hasUsableOfflineCache.mockClear();
        xtreamStore.hydrateCachedContent.mockClear();
        xtreamStore.setSelectedCategory.mockClear();

        router.url = `/workspace/xtreams/${PLAYLIST_ID}/series/303`;
        routerEvents.next(new NavigationEnd(1, router.url, router.url));
        await flushEffects();

        expect(xtreamStore.setSelectedCategory).toHaveBeenCalledWith(303);
        expect(xtreamStore.hasUsableOfflineCache).not.toHaveBeenCalled();
        expect(xtreamStore.hydrateCachedContent).not.toHaveBeenCalled();
        expect(xtreamStore.initializeContent).not.toHaveBeenCalled();
    });

    it.each(['expired', 'inactive', 'unavailable'] as const)(
        'blocks %s portals before import-driven initialization starts',
        async (status) => {
            xtreamStore.checkPortalStatus.mockImplementation(async () => {
                portalStatus.set(status);
                return status;
            });

            TestBed.inject(XtreamWorkspaceRouteSession);
            await flushEffects();

            expect(xtreamStore.checkPortalStatus).toHaveBeenCalled();
            expect(xtreamStore.setContentInitBlockReason).toHaveBeenCalledWith(
                status
            );
            expect(xtreamStore.initializeContent).not.toHaveBeenCalled();
        }
    );

    it.each(['expired', 'inactive', 'unavailable'] as const)(
        'hydrates cached content for %s portals',
        async (status) => {
            hasUsableOfflineCache = true;
            activePlaylist.set(UPDATED_ACTIVE_PLAYLIST);
            xtreamStore.checkPortalStatus.mockImplementation(async () => {
                portalStatus.set(status);
                return status;
            });

            TestBed.inject(XtreamWorkspaceRouteSession);
            await flushEffects();
            await flushEffects();

            expect(xtreamStore.checkPortalStatus).toHaveBeenCalled();
            expect(xtreamStore.hasUsableOfflineCache).toHaveBeenCalledWith(
                'vod'
            );
            expect(xtreamStore.setContentInitBlockReason).toHaveBeenCalledWith(
                null
            );
            expect(xtreamStore.hydrateCachedContent).toHaveBeenCalledWith(
                'vod'
            );
            expect(xtreamStore.initializeContent).not.toHaveBeenCalled();
        }
    );

    it('keeps active cached playlists on the normal initialization path', async () => {
        hasUsableOfflineCache = true;
        activePlaylist.set(UPDATED_ACTIVE_PLAYLIST);
        xtreamStore.checkPortalStatus.mockImplementation(async () => {
            portalStatus.set('active');
            return 'active';
        });

        TestBed.inject(XtreamWorkspaceRouteSession);
        await flushEffects();
        await flushEffects();

        expect(xtreamStore.checkPortalStatus).toHaveBeenCalled();
        expect(xtreamStore.hasUsableOfflineCache).not.toHaveBeenCalled();
        expect(xtreamStore.initializeContent).toHaveBeenCalled();
        expect(xtreamStore.hydrateCachedContent).not.toHaveBeenCalled();
    });

    // 5-FILMS-F3: shown before the answer, the page is ready; its hydration
    // still marks the account loaded, or the offline notice never comes.
    it('marks a page shown before an unavailable status as loaded', async () => {
        xtreamStore.publishWarmContent.mockImplementation(async () => {
            contentLoadStateByType.update((state) => ({
                ...state,
                vod: 'ready',
            }));
        });
        xtreamStore.checkPortalStatus.mockImplementation(async () => {
            portalStatus.set('unavailable');
            return 'unavailable';
        });

        TestBed.inject(XtreamWorkspaceRouteSession);
        await flushEffects();
        await flushEffects();

        expect(xtreamStore.hydrateCachedContent).toHaveBeenCalledWith('vod');
        expect(isContentInitialized()).toBe(true);
        expect(xtreamStore.initializeContent).not.toHaveBeenCalled();
    });

    it('hydrates cached search routes when any Xtream content is persisted', async () => {
        router.url = `/workspace/xtreams/${PLAYLIST_ID}/search`;
        hasUsableOfflineCache = true;
        activePlaylist.set(UPDATED_ACTIVE_PLAYLIST);
        xtreamStore.checkPortalStatus.mockImplementation(async () => {
            portalStatus.set('unavailable');
            return 'unavailable';
        });

        TestBed.inject(XtreamWorkspaceRouteSession);
        await flushEffects();
        await flushEffects();

        expect(xtreamStore.checkPortalStatus).toHaveBeenCalled();
        expect(xtreamStore.hasUsableOfflineCache).toHaveBeenCalledWith(
            'search'
        );
        expect(xtreamStore.setContentInitBlockReason).toHaveBeenCalledWith(
            null
        );
        expect(xtreamStore.hydrateCachedContent).toHaveBeenCalledWith('search');
        expect(xtreamStore.initializeContent).not.toHaveBeenCalled();
    });

    it('rebootstraps the current Xtream playlist when its connection details change', async () => {
        activePlaylist.set(UPDATED_ACTIVE_PLAYLIST);
        currentPlaylist.set(XTREAM_PLAYLIST);
        playlistId.set(PLAYLIST_ID);
        xtreamStore.checkPortalStatus.mockImplementation(async () => {
            portalStatus.set('active');
            return 'active';
        });

        TestBed.inject(XtreamWorkspaceRouteSession);
        await flushEffects();
        await flushEffects();

        expect(xtreamStore.resetStore).toHaveBeenCalledWith(PLAYLIST_ID);
        expect(xtreamStore.setCurrentPlaylist).toHaveBeenCalledWith(
            expect.objectContaining({
                id: PLAYLIST_ID,
                serverUrl: UPDATED_ACTIVE_PLAYLIST.serverUrl,
            })
        );
        expect(xtreamStore.checkPortalStatus).toHaveBeenCalled();
    });

    it('does not clear a cancelled block while an active portal bootstrap finishes', async () => {
        xtreamStore.checkPortalStatus.mockImplementation(async () => {
            portalStatus.set('active');
            return 'active';
        });
        contentInitBlockReason.set('cancelled');

        TestBed.inject(XtreamWorkspaceRouteSession);
        await flushEffects();

        expect(xtreamStore.checkPortalStatus).toHaveBeenCalled();
        expect(xtreamStore.setContentInitBlockReason).not.toHaveBeenCalledWith(
            null
        );
    });
});
