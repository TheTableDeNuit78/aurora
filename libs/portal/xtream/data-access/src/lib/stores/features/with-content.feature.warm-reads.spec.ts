import { TestBed } from '@angular/core/testing';
import { PortalStatusType } from '../../xtream-state';
import {
    createContentTestProviders,
    createContentTestStore,
    createDeferred,
    createPendingRestoreServiceMock,
    waitForCondition,
} from './with-content.feature.spec-helpers';

/**
 * Hears a rejection left unhandled. With zone.js loaded, `Promise` is
 * zone's: node never hears its lost rejections, and jest's sandbox keeps a
 * spec's `process.on('unhandledRejection')` deaf anyway (its `process` is
 * a copy). zone.js calls this hook itself for each one whose zone lets the
 * error through (never inside an NgZone: it keeps it for onError). Only
 * zone's promises reach it: a native one (an `async` function left native)
 * is never heard here. The previous hook still hears each one; returns what
 * puts it back.
 */
function listenToUnhandledRejections(
    listener: (reason: unknown) => void
): () => void {
    const zone = (
        globalThis as unknown as {
            Zone?: { __symbol__(name: string): string; [key: string]: unknown };
        }
    ).Zone;
    if (!zone) {
        throw new Error('zone.js is not loaded: this guard would hear nothing');
    }
    const hook = zone.__symbol__('unhandledPromiseRejectionHandler');
    const previous = zone[hook];
    zone[hook] = function (this: unknown, reason: unknown): void {
        listener(reason);
        if (typeof previous === 'function') {
            (previous as (reason: unknown) => void).call(this, reason);
        }
    };
    return () => {
        zone[hook] = previous;
    };
}

jest.mock('@iptvnator/portal/shared/util', () => ({
    createLogger: () => ({
        debug: jest.fn(),
        info: jest.fn(),
        warn: jest.fn(),
        error: jest.fn(),
    }),
}));

type StreamType = 'live' | 'movie' | 'series';

let checkPortalStatusMock: jest.Mock<Promise<PortalStatusType>, []>;

const TestContentStore = createContentTestStore(() => checkPortalStatusMock());

const LIVE = [{ stream_id: 1, name: 'Chaîne' }];
const MOVIES = [{ stream_id: 2, name: 'Film' }];
const SERIES = [{ series_id: 3, name: 'Série' }];
const ROWS: Record<StreamType, unknown[]> = {
    live: LIVE,
    movie: MOVIES,
    series: SERIES,
};

const flush = async (): Promise<void> => {
    for (let index = 0; index < 5; index += 1) {
        await Promise.resolve();
        await new Promise((resolve) => setTimeout(resolve, 0));
    }
};

// A warm start (every catalog's import completed) reads only the saved
// catalogs: the three reads go to the database together instead of one after
// the other, and the store still publishes them in the same order. Nouveautés
// waited ~345 ms for the chained reads on Hugo's profile, ~205 ms for the same
// reads together (fenêtre 4, 21 nov. 2026).
describe('withContent warm start reads the saved catalogs together', () => {
    let store: InstanceType<typeof TestContentStore>;
    let liveGate: ReturnType<typeof createDeferred<unknown[]>>;
    let dataSource: {
        getCategories: jest.Mock;
        getCachedCategories: jest.Mock;
        getContent: jest.Mock;
        getCachedContent: jest.Mock;
        hasCategories: jest.Mock;
        hasContent: jest.Mock;
        restoreUserData: jest.Mock;
    };
    let databaseService: {
        cancelOperation: jest.Mock;
        clearXtreamImportCache: jest.Mock;
        createOperationId: jest.Mock;
        getXtreamImportStatus: jest.Mock;
        setXtreamImportStatus: jest.Mock;
        supportsDbOperationCancellation: jest.Mock;
    };
    let pendingRestoreService: ReturnType<
        typeof createPendingRestoreServiceMock
    >;

    const typesOf = (mock: jest.Mock, index: number): StreamType[] =>
        mock.mock.calls.map((call) => call[index] as StreamType);

    beforeEach(() => {
        localStorage.clear();
        liveGate = createDeferred<unknown[]>();

        let operationCounter = 0;
        const gatedRead = (type: StreamType) =>
            type === 'live' ? liveGate.promise : Promise.resolve(ROWS[type]);
        dataSource = {
            getCategories: jest.fn().mockResolvedValue([]),
            getCachedCategories: jest.fn().mockResolvedValue([]),
            getContent: jest
                .fn()
                .mockImplementation(
                    (
                        _playlistId: string,
                        _credentials: unknown,
                        type: StreamType
                    ) => gatedRead(type)
                ),
            getCachedContent: jest
                .fn()
                .mockImplementation((_playlistId: string, type: StreamType) =>
                    gatedRead(type)
                ),
            hasCategories: jest.fn().mockResolvedValue(true),
            hasContent: jest.fn().mockResolvedValue(true),
            restoreUserData: jest.fn().mockResolvedValue(undefined),
        };
        databaseService = {
            cancelOperation: jest.fn().mockResolvedValue(true),
            clearXtreamImportCache: jest.fn().mockResolvedValue(true),
            createOperationId: jest
                .fn()
                .mockImplementation((prefix?: string) => {
                    operationCounter += 1;
                    return `${prefix ?? 'db-op'}-${operationCounter}`;
                }),
            getXtreamImportStatus: jest.fn().mockResolvedValue('completed'),
            setXtreamImportStatus: jest.fn().mockResolvedValue(true),
            supportsDbOperationCancellation: jest.fn().mockReturnValue(true),
        };
        checkPortalStatusMock = jest.fn().mockResolvedValue('active');
        pendingRestoreService = createPendingRestoreServiceMock();

        TestBed.configureTestingModule({
            providers: createContentTestProviders(TestContentStore, {
                dataSource,
                databaseService,
                xtreamApiService: {
                    cancelSession: jest.fn().mockResolvedValue(true),
                },
                pendingRestoreService,
                dataService: { sendIpcEvent: jest.fn() },
            }),
        });

        store = TestBed.inject(TestContentStore);
    });

    afterEach(() => {
        localStorage.clear();
    });

    it('starts the three reads before the first one answers, then publishes them in order', async () => {
        const initialization = store.initializeContent();

        await waitForCondition(
            () => dataSource.getCachedContent.mock.calls.length === 3
        );
        expect(typesOf(dataSource.getCachedContent, 1)).toEqual([
            'live',
            'movie',
            'series',
        ]);
        expect(store.importPhase()).toBe('loading-cached');
        expect(store.isImporting()).toBe(false);
        // A saved read saves nothing: no database operation to cancel.
        expect(store.activeImportOperationIds()).toEqual([]);
        expect(store.vodStreams()).toEqual([]);
        expect(store.isContentInitialized()).toBe(false);

        liveGate.resolve(LIVE);
        await initialization;

        // The saved rows never go back to the provider path.
        expect(dataSource.getContent).not.toHaveBeenCalled();
        expect(store.liveStreams()).toEqual(LIVE);
        expect(store.vodStreams()).toEqual(MOVIES);
        expect(store.serialStreams()).toEqual(SERIES);
        expect(store.isContentInitialized()).toBe(true);
        expect(store.isLoadingContent()).toBe(false);
        expect(store.contentLoadStateByType()).toEqual({
            live: 'ready',
            vod: 'ready',
            series: 'ready',
        });
        // The completion marks are written in the same order as before.
        expect(
            databaseService.setXtreamImportStatus.mock.calls.map((call) => [
                call[1],
                call[2],
            ])
        ).toEqual([
            ['live', 'completed'],
            ['movie', 'completed'],
            ['series', 'completed'],
        ]);
        expect(databaseService.createOperationId).not.toHaveBeenCalledWith(
            'db-save-content'
        );
    });

    it('keeps the reads one after the other when a catalog is not fully imported', async () => {
        databaseService.getXtreamImportStatus.mockImplementation(
            async (_playlistId: string, type: StreamType) =>
                type === 'series' ? 'idle' : 'completed'
        );

        const initialization = store.initializeContent();
        await waitForCondition(
            () => dataSource.getContent.mock.calls.length === 1
        );
        await flush();
        expect(typesOf(dataSource.getContent, 2)).toEqual(['live']);
        expect(dataSource.getCachedContent).not.toHaveBeenCalled();

        liveGate.resolve(LIVE);
        await initialization;

        expect(typesOf(dataSource.getContent, 2)).toEqual([
            'live',
            'movie',
            'series',
        ]);
        expect(store.serialStreams()).toEqual(SERIES);
    });

    it('hands an empty saved read back to the provider path, in its turn', async () => {
        dataSource.getCachedContent.mockImplementation(
            (_playlistId: string, type: StreamType) =>
                Promise.resolve(type === 'movie' ? [] : ROWS[type])
        );

        await store.initializeContent();

        expect(typesOf(dataSource.getContent, 2)).toEqual(['movie']);
        // Only the type handed back registers its operation, as before.
        expect(
            databaseService.createOperationId.mock.calls.filter(
                (call) => call[0] === 'db-save-content'
            )
        ).toHaveLength(1);
        expect(store.vodStreams()).toEqual(MOVIES);
        expect(store.liveStreams()).toEqual(LIVE);
        expect(store.serialStreams()).toEqual(SERIES);
    });

    it('falls back to the chained reads when the warm check itself fails', async () => {
        databaseService.getXtreamImportStatus.mockRejectedValue(
            new Error('database closed')
        );

        const initialization = store.initializeContent();
        await waitForCondition(
            () => dataSource.getContent.mock.calls.length === 1
        );
        await flush();
        expect(typesOf(dataSource.getContent, 2)).toEqual(['live']);

        liveGate.resolve(LIVE);
        await initialization;
        expect(store.vodStreams()).toEqual(MOVIES);
    });

    it('keeps a cancelled session from publishing a saved read', async () => {
        const initialization = store.initializeContent();
        await waitForCondition(
            () => dataSource.getCachedContent.mock.calls.length === 3
        );

        await store.cancelImport();
        liveGate.resolve(LIVE);
        await initialization;

        expect(store.liveStreams()).toEqual([]);
        expect(store.isContentInitialized()).toBe(false);
    });

    it('lets no read failure escape when the first read fails', async () => {
        const unhandled: unknown[] = [];
        const onUnhandled = (reason: unknown) => unhandled.push(reason);
        const stopListening = listenToUnhandledRejections(onUnhandled);
        try {
            dataSource.getCachedContent.mockImplementation(
                (_playlistId: string, type: StreamType) =>
                    type === 'live'
                        ? liveGate.promise
                        : Promise.reject(new Error(`${type} read failed`))
            );

            const initialization = store.initializeContent();
            await waitForCondition(
                () => dataSource.getCachedContent.mock.calls.length === 3
            );
            liveGate.reject(new Error('live read failed'));
            await initialization;
            await flush();

            expect(store.contentInitBlockReason()).toBe('error');
            expect(store.isContentInitialized()).toBe(false);
            expect(unhandled).toEqual([]);
        } finally {
            stopListening();
        }
    });

    // B — the route reads a warm playlist's catalogs while the provider
    // answers its status (`prefetchWarmContent`); nothing is published until
    // the path chosen after that status takes the reads.
    describe('read ahead while the provider answers', () => {
        it('reads the scope ahead, and the initialization takes the reads without reading again', async () => {
            await store.prefetchWarmContent('search');

            expect(typesOf(dataSource.getCachedContent, 1)).toEqual([
                'live',
                'movie',
                'series',
            ]);
            expect(store.vodStreams()).toEqual([]);
            expect(store.isContentInitialized()).toBe(false);

            liveGate.resolve(LIVE);
            await store.initializeContent();

            expect(dataSource.getCachedContent).toHaveBeenCalledTimes(3);
            expect(dataSource.getContent).not.toHaveBeenCalled();
            expect(store.liveStreams()).toEqual(LIVE);
            expect(store.vodStreams()).toEqual(MOVIES);
            expect(store.serialStreams()).toEqual(SERIES);
            expect(store.isContentInitialized()).toBe(true);
        });

        // A section reads its own catalog first, then the ones the
        // initialization publishes before it: Films waited 32-74 ms after
        // the status for the live read (fenêtre 1, 27 nov. 2026).
        it('reads the section catalog first, then those published before it', async () => {
            await store.prefetchWarmContent('vod');
            expect(typesOf(dataSource.getCachedContent, 1)).toEqual([
                'movie',
                'live',
            ]);

            liveGate.resolve(LIVE);
            await store.initializeContent();

            expect(typesOf(dataSource.getCachedContent, 1)).toEqual([
                'movie',
                'live',
                'series',
            ]);
            expect(store.liveStreams()).toEqual(LIVE);
            expect(store.vodStreams()).toEqual(MOVIES);
        });

        it('reads Séries first, then Direct and Films, and the initialization reads nothing again', async () => {
            await store.prefetchWarmContent('series');
            expect(typesOf(dataSource.getCachedContent, 1)).toEqual([
                'series',
                'live',
                'movie',
            ]);

            liveGate.resolve(LIVE);
            await store.initializeContent();

            expect(dataSource.getCachedContent).toHaveBeenCalledTimes(3);
            expect(store.serialStreams()).toEqual(SERIES);
        });

        it('reads only Direct ahead for Direct, which is published first', async () => {
            await store.prefetchWarmContent('live');

            expect(typesOf(dataSource.getCachedContent, 1)).toEqual(['live']);
        });

        it('lets the cached hydration of a section take only its own read', async () => {
            await store.prefetchWarmContent('vod');

            await store.hydrateCachedContent('vod');

            expect(typesOf(dataSource.getCachedContent, 1)).toEqual([
                'movie',
                'live',
            ]);
            expect(store.vodStreams()).toEqual(MOVIES);
            expect(store.liveStreams()).toEqual([]);
        });

        it('still shows the loading-cached phase while a taken read is pending', async () => {
            await store.prefetchWarmContent('search');
            const initialization = store.initializeContent();

            await waitForCondition(
                () => store.importPhase() === 'loading-cached'
            );
            liveGate.resolve(LIVE);
            await initialization;

            expect(store.isContentInitialized()).toBe(true);
        });

        it('reads nothing ahead when a catalog is not fully imported', async () => {
            databaseService.getXtreamImportStatus.mockImplementation(
                async (_playlistId: string, type: StreamType) =>
                    type === 'live' ? 'idle' : 'completed'
            );

            await store.prefetchWarmContent('search');

            expect(dataSource.getCachedContent).not.toHaveBeenCalled();
        });

        it('reads nothing ahead while a restore is pending', async () => {
            pendingRestoreService.getOrThrow.mockReturnValue({
                hiddenCategories: [],
                favorites: [],
                recentlyViewed: [],
                playbackPositions: [],
            });

            await store.prefetchWarmContent('search');

            expect(dataSource.getCachedContent).not.toHaveBeenCalled();
        });

        it('reads nothing ahead after a cancelled initialization', async () => {
            localStorage.setItem('xtream-init-cancelled:playlist-1', 'true');

            await store.prefetchWarmContent('search');

            expect(dataSource.getCachedContent).not.toHaveBeenCalled();
        });

        it('reads nothing ahead once the content is initialized', async () => {
            liveGate.resolve(LIVE);
            await store.initializeContent();
            dataSource.getCachedContent.mockClear();

            await store.prefetchWarmContent('search');

            expect(dataSource.getCachedContent).not.toHaveBeenCalled();
        });

        it('drops the reads on release: the initialization reads again', async () => {
            await store.prefetchWarmContent('search');
            store.releaseWarmContentPrefetch();
            liveGate.resolve(LIVE);

            await store.initializeContent();

            expect(dataSource.getCachedContent).toHaveBeenCalledTimes(6);
            expect(store.vodStreams()).toEqual(MOVIES);
        });

        it('drops the reads on a content reset', async () => {
            await store.prefetchWarmContent('search');
            store.resetContent();
            liveGate.resolve(LIVE);

            await store.initializeContent();

            expect(dataSource.getCachedContent).toHaveBeenCalledTimes(6);
        });

        it('lets the cached hydration take the reads too', async () => {
            await store.prefetchWarmContent('search');
            liveGate.resolve(LIVE);

            await store.hydrateCachedContent('search');

            expect(dataSource.getCachedContent).toHaveBeenCalledTimes(3);
            expect(store.liveStreams()).toEqual(LIVE);
            expect(store.vodStreams()).toEqual(MOVIES);
            expect(store.serialStreams()).toEqual(SERIES);
        });

        it('keeps a cancelled session from publishing a taken read', async () => {
            await store.prefetchWarmContent('search');
            const initialization = store.initializeContent();
            await waitForCondition(
                () => store.importPhase() === 'loading-cached'
            );

            await store.cancelImport();
            liveGate.resolve(LIVE);
            await initialization;

            expect(store.liveStreams()).toEqual([]);
            expect(store.isContentInitialized()).toBe(false);
        });

        it('lets a read that nobody took fail silently', async () => {
            const unhandled: unknown[] = [];
            const onUnhandled = (reason: unknown) => unhandled.push(reason);
            const stopListening = listenToUnhandledRejections(onUnhandled);
            try {
                await store.prefetchWarmContent('search');
                store.releaseWarmContentPrefetch();
                liveGate.reject(new Error('live read failed'));
                await flush();

                expect(unhandled).toEqual([]);
            } finally {
                stopListening();
            }
        });
    });
});

describe('listenToUnhandledRejections (the guard of these specs)', () => {
    it('hears a rejection left unhandled while it listens, and only then', async () => {
        // zone.js may write one line per planted rejection (zone-testing
        // silences it today): kept quiet either way.
        const error = jest
            .spyOn(console, 'error')
            .mockImplementation(() => undefined);
        const heard = jest.fn();
        // An outer listener stands for the hook found before: it must still
        // hear both rejections, the one heard by `heard` too.
        const outer = jest.fn();
        const stopOuter = listenToUnhandledRejections(outer);
        try {
            const stopListening = listenToUnhandledRejections(heard);
            try {
                void Promise.reject(new Error('planted while listening'));
                void Promise.reject(new Error('held')).catch(() => undefined);
                await new Promise((resolve) => setTimeout(resolve));

                expect(heard).toHaveBeenCalledTimes(1);
                expect(String(heard.mock.calls[0]?.[0])).toContain(
                    'planted while listening'
                );
            } finally {
                stopListening();
            }

            void Promise.reject(new Error('planted after'));
            await new Promise((resolve) => setTimeout(resolve));

            expect(heard).toHaveBeenCalledTimes(1);
            expect(outer).toHaveBeenCalledTimes(2);
        } finally {
            stopOuter();
            error.mockRestore();
        }
    });
});
