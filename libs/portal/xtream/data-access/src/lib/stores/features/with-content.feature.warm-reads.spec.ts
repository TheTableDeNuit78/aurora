import { TestBed } from '@angular/core/testing';
import {
    RuntimeCapabilitiesService,
    SourceActivityService,
} from '@iptvnator/services';
import { PortalStatusType } from '../../xtream-state';
import {
    createContentTestProviders,
    createContentTestStore,
    createDeferred,
    createPendingRestoreServiceMock,
    PENDING_RESTORE_STATE,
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
const CATEGORIES = [{ category_id: '5', category_name: 'Action' }];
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
            getCachedCategories: jest.fn().mockResolvedValue(CATEGORIES),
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

    // Idea 111: the account has a catalog, so its pages stay free: the open
    // one is read first, and the next turn follows him to another page.
    it('keeps the reads one after the other when a catalog is not fully imported, the open page first', async () => {
        databaseService.getXtreamImportStatus.mockImplementation(
            async (_playlistId: string, type: StreamType) =>
                type === 'series' ? 'idle' : 'completed'
        );
        store.setOpenScope('live');
        const loading: boolean[] = [];
        dataSource.getContent.mockImplementation(
            (_playlistId: string, _credentials: unknown, type: StreamType) => {
                loading.push(store.isLoadingContent());
                return type === 'live'
                    ? liveGate.promise
                    : Promise.resolve(ROWS[type]);
            }
        );

        const initialization = store.initializeContent();
        await waitForCondition(
            () => dataSource.getContent.mock.calls.length === 1
        );
        await flush();
        expect(typesOf(dataSource.getContent, 2)).toEqual(['live']);
        expect(dataSource.getCachedContent).not.toHaveBeenCalled();

        store.setOpenScope('series');
        liveGate.resolve(LIVE);
        await initialization;

        expect(typesOf(dataSource.getContent, 2)).toEqual([
            'live',
            'series',
            'movie',
        ]);
        expect(store.serialStreams()).toEqual(SERIES);
        expect(store.vodStreams()).toEqual(MOVIES);
        // Loading until the last of them, whichever it is.
        expect(loading).toEqual([true, true, true]);
        expect(store.isLoadingContent()).toBe(false);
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
    // answers its status (`prefetchWarmContent`). The open page's own shows as
    // soon as it is read (`publishWarmContent`, 5-FILMS-F3); the others wait
    // for the path chosen after that status.
    describe('read ahead while the provider answers', () => {
        it('reads the scope ahead, and the initialization takes the reads without reading again', async () => {
            await store.prefetchWarmContent('search');

            expect(typesOf(dataSource.getCachedContent, 1)).toEqual([
                'live',
                'movie',
                'series',
            ]);
            // The search is no type's page: nothing shows before the status.
            await store.publishWarmContent();
            expect(store.vodStreams()).toEqual([]);
            expect(store.isContentInitialized()).toBe(false);

            liveGate.resolve(LIVE);
            await store.initializeContent();

            expect(dataSource.getCachedContent).toHaveBeenCalledTimes(3);
            expect(dataSource.getContent).not.toHaveBeenCalled();
            // Nor does it ask the three statuses the reads relied on again.
            expect(databaseService.getXtreamImportStatus).toHaveBeenCalledTimes(
                3
            );
            expect(store.liveStreams()).toEqual(LIVE);
            expect(store.vodStreams()).toEqual(MOVIES);
            expect(store.serialStreams()).toEqual(SERIES);
            expect(store.isContentInitialized()).toBe(true);
        });

        it('takes the statuses still on their way; unreadable, they are asked again', async () => {
            const marks = createDeferred<string>();
            databaseService.getXtreamImportStatus.mockReturnValue(
                marks.promise
            );
            const ahead = store.prefetchWarmContent('search');
            const ready = store.initializeContent();
            liveGate.resolve(LIVE);
            await flush();
            expect(databaseService.getXtreamImportStatus).toHaveBeenCalledTimes(
                3
            );

            databaseService.getXtreamImportStatus.mockResolvedValue(
                'completed'
            );
            marks.reject(new Error('the database did not answer'));
            await Promise.all([ahead, ready]);

            expect(databaseService.getXtreamImportStatus).toHaveBeenCalledTimes(
                6
            );
            expect(store.vodStreams()).toEqual(MOVIES);
        });

        it('asks the statuses again when a refresh emptied the catalog since', async () => {
            await store.prefetchWarmContent('search');
            TestBed.inject(SourceActivityService).markCatalogEmptied(
                'playlist-1'
            );
            liveGate.resolve(LIVE);

            await store.initializeContent();

            expect(databaseService.getXtreamImportStatus).toHaveBeenCalledTimes(
                6
            );
        });

        // A section reads its own catalog first, then the ones the
        // initialization publishes before it: Films waited 32-74 ms after
        // the status for the live read (fenêtre 1, 27 nov. 2026), then for
        // the provider itself, their films already read (5-FILMS-F3).
        it('shows the section as soon as it is read, then loads the others without asking it again', async () => {
            await store.prefetchWarmContent('vod');
            expect(typesOf(dataSource.getCachedContent, 1)).toEqual([
                'movie',
                'live',
            ]);

            // Direct is still being read, and nobody gave the status.
            await store.publishWarmContent();
            expect(store.vodStreams()).toEqual(MOVIES);
            expect(store.vodStreamsPlaylistId()).toBe('playlist-1');
            expect(store.vodCategories()).toEqual(CATEGORIES);
            expect(store.vodCategoriesPlaylistId()).toBe('playlist-1');
            expect(store.contentLoadStateByType().vod).toBe('ready');
            expect(store.isContentInitialized()).toBe(false);

            const initialization = store.initializeContent();
            // On screen, never sent back to its loading.
            expect(store.contentLoadStateByType()).toEqual({
                live: 'loading',
                vod: 'ready',
                series: 'loading',
            });
            liveGate.resolve(LIVE);
            await initialization;

            expect(typesOf(dataSource.getCachedContent, 1)).toEqual([
                'movie',
                'live',
                'series',
            ]);
            expect(typesOf(dataSource.getCategories, 2)).toEqual([
                'live',
                'series',
            ]);
            expect(dataSource.getContent).not.toHaveBeenCalled();
            expect(store.liveStreams()).toEqual(LIVE);
            expect(store.vodStreams()).toEqual(MOVIES);
            expect(store.vodCategories()).toEqual(CATEGORIES);
            expect(store.isContentInitialized()).toBe(true);
            // Its completion mark is still rewritten, in its turn: that is
            // what links the favorites again.
            expect(typesOf(databaseService.setXtreamImportStatus, 1)).toEqual([
                'live',
                'movie',
                'series',
            ]);
        });

        it('leaves an empty saved catalog to the provider path, without reading it again', async () => {
            dataSource.getCachedContent.mockImplementation(
                (_playlistId: string, type: StreamType) =>
                    Promise.resolve(type === 'movie' ? [] : ROWS[type])
            );
            await store.prefetchWarmContent('vod');
            await store.publishWarmContent();
            expect(store.contentLoadStateByType().vod).not.toBe('ready');

            await store.initializeContent();
            expect(typesOf(dataSource.getContent, 2)).toEqual(['movie']);
            expect(dataSource.getCachedContent).toHaveBeenCalledTimes(3);
            expect(store.vodStreams()).toEqual(MOVIES);
        });

        // Each of these happens while the page's catalog is being read.
        it.each<[string, () => unknown]>([
            [
                'no category is saved',
                () => dataSource.getCachedCategories.mockResolvedValue([]),
            ],
            ['the account is reset', () => store.resetContent()],
            ['another account opens', () => store.switchPlaylist('playlist-2')],
            ['the load starts', () => store.initializeContent()],
            [
                'the load is blocked',
                () => store.setContentInitBlockReason('error'),
            ],
            ['its categories are read again', () => store.reloadCategories()],
            [
                'its rows are to be read again',
                () => store.reloadCachedContent(),
            ],
            [
                'a restore arrives',
                () =>
                    pendingRestoreService.getOrThrow.mockReturnValue(
                        PENDING_RESTORE_STATE
                    ),
            ],
        ])('shows nothing ahead when %s', async (_when, happens) => {
            if (_when === 'no category is saved') happens();
            await store.prefetchWarmContent('vod');
            const publishing = store.publishWarmContent();
            if (_when !== 'no category is saved') void happens();
            await publishing;

            expect(store.vodStreams()).toEqual([]);
            expect(store.contentLoadStateByType().vod).not.toBe('ready');
        });

        // 5-FILMS-1ER-CLIC-DESSIN-VIDE-F3: these questions left the page empty
        // for one image, its films already in memory.
        describe('its questions asked as the pointer reaches the tab', () => {
            let still: ReturnType<typeof createDeferred<boolean>>;
            let aheadStillTrue: jest.Mock;
            const statuses = () =>
                databaseService.getXtreamImportStatus.mock.calls.length;

            beforeEach(async () => {
                still = createDeferred<boolean>();
                aheadStillTrue = jest.fn(() => still.promise);
                Object.assign(dataSource, {
                    askAhead: jest.fn().mockResolvedValue(undefined),
                    aheadStillTrue,
                });
                await store.askWarmContentAhead('playlist-1');
                expect(statuses()).toBe(3);
                databaseService.getXtreamImportStatus.mockClear();
            });
            afterEach(() => jest.restoreAllMocks());

            it.each([true, false])(
                'shows the films with no question left, still true: %s',
                async (same) => {
                    await store.prefetchWarmContent('vod');
                    await store.publishWarmContent();
                    expect(store.vodStreams()).toEqual(MOVIES);
                    expect(statuses()).toBe(0);

                    liveGate.resolve(LIVE);
                    await store.initializeContent();
                    const changed = [{ stream_id: 9, name: 'Film changé' }];
                    dataSource.getContent.mockImplementation(
                        async (_id: string, _to: unknown, type: StreamType) =>
                            type === 'movie' ? changed : ROWS[type]
                    );
                    still.resolve(same);
                    await flush();
                    expect(store.vodStreams()).toEqual(same ? MOVIES : changed);
                }
            );

            it('checks the lists of a page that shows none ahead, once all are read', async () => {
                await store.prefetchWarmContent('search');
                await flush();
                expect(aheadStillTrue).not.toHaveBeenCalled();
                liveGate.resolve(LIVE);
                await flush();
                expect(aheadStillTrue).toHaveBeenCalledTimes(1);
            });

            it('asks them again for another account, once late, and the next time', async () => {
                const clock = jest.spyOn(Date, 'now');
                clock.mockReturnValue(Date.now() + 60_000);
                await store.prefetchWarmContent('vod');
                expect(statuses()).toBe(3);
                clock.mockRestore();

                await store.askWarmContentAhead('playlist-2');
                databaseService.getXtreamImportStatus.mockClear();
                await store.prefetchWarmContent('vod');
                expect(statuses()).toBe(3);

                await store.askWarmContentAhead('playlist-1');
                await store.prefetchWarmContent('vod');
                databaseService.getXtreamImportStatus.mockClear();
                await store.prefetchWarmContent('vod');
                expect(statuses()).toBe(3);
            });

            it('shows nothing ahead of an import left halfway', async () => {
                databaseService.getXtreamImportStatus.mockResolvedValue('idle');
                await store.askWarmContentAhead('playlist-1');
                await store.prefetchWarmContent('vod');
                await store.publishWarmContent();
                expect(store.vodStreams()).toEqual([]);
            });

            it('asks nothing for the account already on screen, nor before a restore', async () => {
                pendingRestoreService.getOrThrow.mockReturnValueOnce(
                    PENDING_RESTORE_STATE
                );
                await store.askWarmContentAhead('playlist-1');
                expect(statuses()).toBe(0);

                liveGate.resolve(LIVE);
                await store.initializeContent();
                databaseService.getXtreamImportStatus.mockClear();
                await store.askWarmContentAhead('playlist-1');
                expect(statuses()).toBe(0);
            });
        });

        it('reads the shown section again when a restore arrived since', async () => {
            await store.prefetchWarmContent('vod');
            await store.publishWarmContent();
            pendingRestoreService.getOrThrow.mockReturnValue(
                PENDING_RESTORE_STATE
            );
            const restored = [{ stream_id: 4, name: 'Film restauré' }];
            dataSource.getCachedContent.mockImplementation(
                (_playlistId: string, type: StreamType) =>
                    Promise.resolve(type === 'movie' ? restored : ROWS[type])
            );
            liveGate.resolve(LIVE);

            await store.initializeContent();

            expect(
                typesOf(dataSource.getCachedContent, 1).filter(
                    (type) => type === 'movie'
                )
            ).toHaveLength(2);
            expect(databaseService.getXtreamImportStatus).toHaveBeenCalledTimes(
                6
            );
            // Read, and shown: never left on its loading.
            expect(store.vodStreams()).toEqual(restored);
            expect(store.contentLoadStateByType().vod).toBe('ready');
            expect(store.isContentInitialized()).toBe(true);
        });

        it('reads Séries first, then Direct and Films, and the initialization reads nothing again', async () => {
            await store.prefetchWarmContent('series');
            expect(typesOf(dataSource.getCachedContent, 1)).toEqual([
                'series',
                'live',
                'movie',
            ]);
            await store.publishWarmContent();
            expect(store.serialStreams()).toEqual(SERIES);
            expect(store.serialStreamsPlaylistId()).toBe('playlist-1');
            expect(store.serialCategories()).toEqual(CATEGORIES);
            expect(store.contentLoadStateByType().series).toBe('ready');

            // Films shown, the content is loaded: the last marks written in
            // the background hold nothing back, as before.
            const marks = createDeferred<boolean>();
            databaseService.setXtreamImportStatus.mockReturnValue(
                marks.promise
            );
            const initialization = store.initializeContent();
            liveGate.resolve(LIVE);
            await waitForCondition(
                () => store.contentLoadStateByType().vod === 'ready'
            );
            await flush();
            expect(store.isLoadingContent()).toBe(false);
            marks.resolve(true);
            await initialization;

            expect(dataSource.getCachedContent).toHaveBeenCalledTimes(3);
            expect(store.serialStreams()).toEqual(SERIES);
        });

        it('reads only Direct ahead for Direct, which is published first', async () => {
            await store.prefetchWarmContent('live');

            expect(typesOf(dataSource.getCachedContent, 1)).toEqual(['live']);

            liveGate.resolve(LIVE);
            await store.publishWarmContent();
            expect(store.liveStreams()).toEqual(LIVE);
            expect(store.liveCategories()).toEqual(CATEGORIES);
            expect(store.contentLoadStateByType().live).toBe('ready');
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

        it('hydrates a section already shown without a read; a later retry reads it again', async () => {
            await store.prefetchWarmContent('vod');
            await store.publishWarmContent();

            await store.hydrateCachedContent('vod');
            expect(dataSource.getCachedContent).toHaveBeenCalledTimes(2);
            expect(store.isContentInitialized()).toBe(true);
            expect(store.vodStreams()).toEqual(MOVIES);

            liveGate.resolve(LIVE);
            await store.retryContentInitialization();
            expect(
                typesOf(dataSource.getCachedContent, 1).filter(
                    (type) => type === 'movie'
                )
            ).toHaveLength(2);
            expect(databaseService.getXtreamImportStatus).toHaveBeenCalledTimes(
                6
            );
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

        it('drops what it read ahead when a catalog is not fully imported', async () => {
            databaseService.getXtreamImportStatus.mockImplementation(
                async (_playlistId: string, type: StreamType) =>
                    type === 'live' ? 'idle' : 'completed'
            );

            await store.prefetchWarmContent('vod');
            await store.publishWarmContent();

            expect(store.vodStreams()).toEqual([]);
            expect(store.vodCategories()).toEqual([]);
        });

        it('asks for the rows without waiting to know that the catalog is whole; dropped meanwhile, they stay dropped', async () => {
            const dropped = createDeferred<string>();
            databaseService.getXtreamImportStatus.mockReturnValue(
                dropped.promise
            );
            const first = store.prefetchWarmContent('vod');
            await store.reloadCategories();
            dropped.resolve('completed');
            await first;
            await store.publishWarmContent();
            expect(store.vodStreams()).toEqual([]);

            const late = createDeferred<string>();
            databaseService.getXtreamImportStatus.mockReturnValue(late.promise);
            const older = store.prefetchWarmContent('vod');
            const marks = createDeferred<string>();
            databaseService.getXtreamImportStatus.mockReturnValue(
                marks.promise
            );
            dataSource.getCachedContent.mockClear();
            const ahead = store.prefetchWarmContent('vod');
            expect(typesOf(dataSource.getCachedContent, 1)).toEqual([
                'movie',
                'live',
            ]);

            // The answer of an older read drops that one only.
            late.resolve('idle');
            await older;
            marks.resolve('completed');
            await ahead;
            await store.publishWarmContent();
            expect(store.vodStreams()).toEqual(MOVIES);
        });

        // The browser keeps none; the phone app keeps the provider's (3.39),
        // and Films waited there for the three lists, read side by side
        // (5-TEL-PREMIERS-FILMS-2-A-7-S-F7: 2.0 and 7.4 s to its posters).
        it.each([
            ['none on hand', false],
            ['its own, before the others', true],
        ])('without a database, the open page: %s', async (_what, onHand) => {
            TestBed.resetTestingModule();
            TestBed.configureTestingModule({
                providers: [
                    createContentTestProviders(TestContentStore, {
                        dataSource,
                        databaseService,
                        xtreamApiService: {},
                        pendingRestoreService,
                        dataService: {},
                    }),
                    {
                        provide: RuntimeCapabilitiesService,
                        useValue: { supportsXtreamSqliteDataSource: false },
                    },
                ],
            });

            dataSource.hasContent.mockResolvedValue(onHand);
            const device = TestBed.inject(TestContentStore);

            await device.prefetchWarmContent('vod');
            // No other list is opened beside it.
            expect(dataSource.hasContent.mock.calls).toEqual([
                ['playlist-1', 'movie'],
            ]);
            expect(typesOf(dataSource.getCachedContent, 1)).toEqual(
                onHand ? ['movie'] : []
            );
            // Nobody gave the status, and no list was asked of the provider.
            await device.publishWarmContent();
            expect(device.vodStreams()).toEqual(onHand ? MOVIES : []);
            expect(device.vodCategories()).toEqual(onHand ? CATEGORIES : []);
            expect(dataSource.getCategories).not.toHaveBeenCalled();
            expect(dataSource.getContent).not.toHaveBeenCalled();

            liveGate.resolve(LIVE);
            await device.initializeContent();
            expect(typesOf(dataSource.getContent, 2)).toEqual(
                onHand ? ['live', 'series'] : ['live', 'movie', 'series']
            );
            expect(device.vodStreams()).toEqual(MOVIES);
            expect(device.serialStreams()).toEqual(SERIES);
            expect(device.isContentInitialized()).toBe(true);

            // The search: its three groups' lists, one after the other, each
            // shown as soon as it is read.
            device.resetContent();
            liveGate = createDeferred<unknown[]>();
            const films = createDeferred<boolean>();
            dataSource.hasContent
                .mockClear()
                .mockImplementation((_playlistId: string, type: StreamType) =>
                    type === 'movie' ? films.promise : Promise.resolve(onHand)
                );
            dataSource.getCategories.mockClear();
            dataSource.getContent.mockClear();
            const ahead = device.prefetchWarmContent('search');
            await flush();
            expect(typesOf(dataSource.hasContent, 1)).toEqual(['movie']);
            films.resolve(onHand);
            await ahead;
            const publishing = device.publishWarmContent();
            await flush();
            expect(typesOf(dataSource.hasContent, 1)).toEqual([
                'movie',
                'series',
                'live',
            ]);
            // Direct is still being read.
            expect(device.vodStreams()).toEqual(onHand ? MOVIES : []);
            expect(device.serialStreams()).toEqual(onHand ? SERIES : []);
            expect(device.liveStreams()).toEqual([]);
            expect(device.isContentInitialized()).toBe(false);
            liveGate.resolve(LIVE);
            await publishing;
            await device.initializeContent();
            // Shown ahead, none is asked nor shown again.
            expect(dataSource.getCategories).toHaveBeenCalledTimes(
                onHand ? 0 : 3
            );
            expect(dataSource.getContent).toHaveBeenCalledTimes(onHand ? 0 : 3);
            expect(device.liveStreams()).toEqual(LIVE);
            expect(device.isContentInitialized()).toBe(true);

            // Not found ahead, a list found since is read, never shown empty.
            device.resetContent();
            dataSource.hasContent.mockResolvedValue(false);
            await device.prefetchWarmContent('vod');
            await device.hydrateCachedContent('vod');
            expect(device.vodStreams()).toEqual(MOVIES);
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
