import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatSnackBar } from '@angular/material/snack-bar';
import { Router } from '@angular/router';
import { Store } from '@ngrx/store';
import { TranslateService } from '@ngx-translate/core';
import { of } from 'rxjs';
import { DialogService } from '@iptvnator/ui/components';
import {
    DataService,
    DatabaseService,
    DbOperationEvent,
    PlaybackPositionService,
    PlaylistRefreshService,
    RuntimeCapabilitiesService,
    SettingsStore,
    SourceActivityService,
} from '@iptvnator/services';
import { XtreamDailyRefreshService } from '@iptvnator/services/xtream-daily-refresh';
import { ChannelActions, PlaylistActions } from '@iptvnator/m3u-state';
import {
    CONNECTIVITY_GUARD_RESET,
    ELECTRON_BRIDGE_SECURITY_ERROR_CODES,
    PLAYLIST_UPDATE,
    Playlist,
    PlaylistMeta,
    PlaylistRefreshEmptyError,
    SECURITY_ERROR_PREFIX,
} from '@iptvnator/shared/interfaces';
import {
    RENDERER_PERFORMANCE_PHASE_HOOK_KEY,
    type RendererPerformancePhaseEvent,
} from '@iptvnator/shared/logging';
import { PlaylistContextFacade } from '@iptvnator/playlist/shared/util';
import { PlaylistRefreshActionService } from './playlist-refresh-action.service';
import { XtreamRefreshFlowService } from './xtream-refresh-flow.service';

const performanceHookSymbol = Symbol.for(RENDERER_PERFORMANCE_PHASE_HOOK_KEY);

function setPerformanceHook(
    hook: ((event: RendererPerformancePhaseEvent) => void) | null
): void {
    const target = globalThis as unknown as Record<symbol, unknown>;
    if (hook === null) {
        delete target[performanceHookSymbol];
    } else {
        target[performanceHookSymbol] = hook;
    }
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

function createAbortError(): Error {
    const error = new Error('Cancelled');
    error.name = 'AbortError';
    return error;
}

function createPlaylistMeta(
    overrides: Partial<PlaylistMeta> = {}
): PlaylistMeta {
    return {
        _id: 'playlist-1',
        title: 'Xtream Playlist',
        serverUrl: 'http://localhost:8080',
        username: 'demo',
        password: 'secret',
        ...overrides,
    } as PlaylistMeta;
}

describe('PlaylistRefreshActionService', () => {
    let service: PlaylistRefreshActionService;
    let databaseService: {
        readAppState: jest.Mock;
        setAppState: jest.Mock;
        getXtreamImportStatus: jest.Mock;
        getAllXtreamCategories: jest.Mock;
        createOperationId: jest.Mock;
        deleteXtreamPlaylistContent: jest.Mock;
        updateXtreamPlaylistDetails: jest.Mock;
    };
    let dataService: {
        sendIpcEvent: jest.Mock;
    };
    let dialogService: {
        openConfirmDialog: jest.Mock;
    };
    let router: {
        navigate: jest.Mock;
    };
    let snackBar: {
        open: jest.Mock;
    };
    let store: {
        dispatch: jest.Mock;
    };
    let playlistRefreshService: {
        refreshPlaylist: jest.Mock;
    };
    let playbackPositionService: {
        getAllPlaybackPositions: jest.Mock;
    };
    let settingsStore: {
        getSettings: jest.Mock;
        getTrustOptions: jest.Mock;
        updateSettings: jest.Mock;
    };
    let runtime: {
        supportsPlaylistRefresh: boolean;
        supportsXtreamSqliteDataSource: boolean;
    };
    let routeProvider: ReturnType<
        typeof signal<'playlists' | 'xtreams' | null>
    >;
    let resolvedPlaylistId: ReturnType<typeof signal<string | null>>;
    let dailyRefresh: { updateAccount: jest.Mock; isUpdating: jest.Mock };

    /**
     * C216 a: « Actualiser » updates an Xtream account in place; the
     * re-import these tests follow is the fallback when the update cannot
     * run (here, an older main process), so they wait for its dialog.
     */
    async function startReimport(item: PlaylistMeta): Promise<void> {
        service.refresh(item);
        for (
            let tick = 0;
            tick < 50 && !dialogService.openConfirmDialog.mock.calls.length;
            tick++
        ) {
            await new Promise((resolve) => setTimeout(resolve, 0));
        }
    }

    beforeEach(() => {
        localStorage.clear();
        dailyRefresh = {
            updateAccount: jest.fn().mockResolvedValue({
                status: 'unsupported',
            }),
            isUpdating: jest.fn(() => false),
        };

        databaseService = {
            readAppState: jest.fn().mockResolvedValue({ value: null }),
            setAppState: jest.fn().mockResolvedValue(true),
            getXtreamImportStatus: jest.fn().mockResolvedValue('completed'),
            getAllXtreamCategories: jest
                .fn()
                .mockImplementation(async (_id, type) =>
                    type === 'live'
                        ? [{ xtream_id: 404, type: 'live', hidden: true }]
                        : []
                ),
            createOperationId: jest.fn((prefix: string) => `${prefix}-op`),
            deleteXtreamPlaylistContent: jest.fn().mockResolvedValue({
                success: true,
                favorites: [
                    {
                        xtreamId: 101,
                        contentType: 'live',
                    },
                    {
                        xtreamId: 202,
                        contentType: 'movie',
                    },
                ],
                recentlyViewed: [
                    {
                        xtreamId: 303,
                        contentType: 'series',
                        viewedAt: '2026-04-04T08:00:00.000Z',
                    },
                ],
                hiddenCategories: [{ xtreamId: 404, categoryType: 'live' }],
            }),
            updateXtreamPlaylistDetails: jest.fn().mockResolvedValue(true),
        };
        dataService = {
            sendIpcEvent: jest.fn(),
        };
        dialogService = {
            openConfirmDialog: jest.fn(),
        };
        router = {
            navigate: jest.fn().mockResolvedValue(true),
        };
        snackBar = {
            open: jest.fn(() => ({
                onAction: () => of(undefined),
            })),
        };
        store = {
            dispatch: jest.fn(),
        };
        playlistRefreshService = {
            refreshPlaylist: jest.fn(),
        };
        playbackPositionService = {
            getAllPlaybackPositions: jest.fn().mockResolvedValue([]),
        };
        settingsStore = {
            getSettings: jest.fn(() => ({
                trustedInsecureTlsHosts: ['playlist.local'],
            })),
            getTrustOptions: jest.fn(() => ({
                trustedPrivateNetworkEpgUrls: [],
                trustedInsecureTlsHosts: ['playlist.local'],
            })),
            updateSettings: jest.fn().mockResolvedValue(undefined),
        };
        runtime = {
            supportsPlaylistRefresh: true,
            supportsXtreamSqliteDataSource: true,
        };
        routeProvider = signal<'playlists' | 'xtreams' | null>('xtreams');
        resolvedPlaylistId = signal<string | null>(null);

        TestBed.configureTestingModule({
            providers: [
                PlaylistRefreshActionService,
                {
                    provide: Router,
                    useValue: router,
                },
                {
                    provide: Store,
                    useValue: store,
                },
                {
                    provide: TranslateService,
                    useValue: {
                        instant: jest.fn((key: string) => key),
                    },
                },
                {
                    provide: MatSnackBar,
                    useValue: snackBar,
                },
                {
                    provide: DialogService,
                    useValue: dialogService,
                },
                {
                    provide: DatabaseService,
                    useValue: databaseService,
                },
                {
                    provide: DataService,
                    useValue: dataService,
                },
                {
                    provide: PlaylistRefreshService,
                    useValue: playlistRefreshService,
                },
                {
                    provide: PlaybackPositionService,
                    useValue: playbackPositionService,
                },
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: runtime,
                },
                {
                    provide: SettingsStore,
                    useValue: settingsStore,
                },
                {
                    provide: PlaylistContextFacade,
                    useValue: {
                        routeProvider,
                        resolvedPlaylistId,
                    },
                },
                { provide: XtreamDailyRefreshService, useValue: dailyRefresh },
            ],
        });

        service = TestBed.inject(PlaylistRefreshActionService);
    });

    afterEach(() => {
        setPerformanceHook(null);
        jest.restoreAllMocks();
        localStorage.clear();
    });

    it('rejects refresh while a shared deletion owns the source', () => {
        const playlist = createPlaylistMeta({
            serverUrl: undefined,
            url: 'https://example.test/list.m3u',
        });
        const release = TestBed.inject(SourceActivityService).begin([
            playlist._id,
        ]);
        expect(service.canRefresh(playlist)).toBe(false);
        service.refresh(playlist);
        expect(playlistRefreshService.refreshPlaylist).not.toHaveBeenCalled();
        release();
        expect(service.canRefresh(playlist)).toBe(true);
    });
    it('treats file-backed M3U playlists as refreshable when the refresh bridge is available', () => {
        runtime.supportsPlaylistRefresh = true;

        expect(
            service.canRefresh(
                createPlaylistMeta({
                    serverUrl: undefined,
                    username: undefined,
                    password: undefined,
                    filePath: '/tmp/local-source.m3u',
                })
            )
        ).toBe(true);
    });

    it('does not expose file-backed M3U refresh without the refresh bridge', () => {
        runtime.supportsPlaylistRefresh = false;

        expect(
            service.canRefresh(
                createPlaylistMeta({
                    serverUrl: undefined,
                    username: undefined,
                    password: undefined,
                    filePath: '/tmp/local-source.m3u',
                })
            )
        ).toBe(false);
    });

    it('treats URL-backed M3U playlists as refreshable without the refresh bridge', () => {
        runtime.supportsPlaylistRefresh = false;

        expect(
            service.canRefresh(
                createPlaylistMeta({
                    serverUrl: undefined,
                    username: undefined,
                    password: undefined,
                    url: 'https://example.com/playlist.m3u',
                })
            )
        ).toBe(true);
    });

    it('uses the browser URL refresh path when the refresh bridge is unavailable', async () => {
        runtime.supportsPlaylistRefresh = false;
        let answer!: () => void;
        dataService.sendIpcEvent.mockReturnValueOnce(
            new Promise<void>((resolve) => {
                answer = resolve;
            })
        );
        const activity = TestBed.inject(SourceActivityService);
        const playlist = createPlaylistMeta({
            _id: 'playlist-url',
            title: 'URL playlist',
            serverUrl: undefined,
            username: undefined,
            password: undefined,
            url: 'https://example.com/playlist.m3u',
            userAgent: 'IPTVnator-Test/1.0',
        });

        service.refresh(playlist);

        expect(dataService.sendIpcEvent).toHaveBeenCalledWith(PLAYLIST_UPDATE, {
            id: 'playlist-url',
            title: 'URL playlist',
            url: 'https://example.com/playlist.m3u',
            userAgent: 'IPTVnator-Test/1.0',
        });
        expect(playlistRefreshService.refreshPlaylist).not.toHaveBeenCalled();
        // Busy, and held for removal and other refreshes, until it answers.
        expect(service.isSourceBusy('playlist-url')).toBe(true);
        expect(activity.isBusy('playlist-url')).toBe(true);

        answer();
        await Promise.resolve();
        await Promise.resolve();
        expect(service.isSourceBusy('playlist-url')).toBe(false);
        expect(activity.isBusy('playlist-url')).toBe(false);
    });

    it('tracks a header M3U refresh by source until the operation settles', async () => {
        const playlist = createPlaylistMeta({
            _id: 'busy',
            serverUrl: undefined,
            username: undefined,
            password: undefined,
            url: 'https://source.test/list',
        });
        let resolve!: (value: Playlist) => void;
        playlistRefreshService.refreshPlaylist.mockReturnValue(
            new Promise((r) => {
                resolve = r;
            })
        );
        const activity = TestBed.inject(SourceActivityService);
        service.refresh(playlist);
        expect(service.isSourceBusy('busy')).toBe(true);
        expect(service.isWorking()).toBe(true);
        expect(service.isSourceBusy('other')).toBe(false);
        // One refresh at a time: no other source is offered meanwhile.
        const other = createPlaylistMeta({
            _id: 'other',
            serverUrl: undefined,
            username: undefined,
            password: undefined,
            url: 'https://source.test/other',
        });
        expect(service.canRefresh(other)).toBe(false);
        // The Sources page and the removal guard see it too.
        expect(activity.isBusy('busy')).toBe(true);
        resolve({ _id: 'busy', playlist: { items: [] } } as Playlist);
        await Promise.resolve();
        await Promise.resolve();
        expect(service.isSourceBusy('busy')).toBe(false);
        expect(service.isWorking()).toBe(false);
        expect(activity.isBusy('busy')).toBe(false);
        expect(service.canRefresh(other)).toBe(true);
    });

    it('passes trusted TLS hosts to URL-backed M3U refreshes', async () => {
        const playlist = createPlaylistMeta({
            _id: 'playlist-url',
            title: 'URL playlist',
            serverUrl: undefined,
            username: undefined,
            password: undefined,
            url: 'https://playlist.local/list.m3u',
            userAgent: 'IPTVnator-Test/1.0',
        });
        playlistRefreshService.refreshPlaylist.mockResolvedValue({
            _id: playlist._id,
            playlist: { items: [] },
        } as Playlist);

        service.refresh(playlist);
        await Promise.resolve();

        expect(playlistRefreshService.refreshPlaylist).toHaveBeenCalledWith(
            expect.objectContaining({
                url: 'https://playlist.local/list.m3u',
                userAgent: 'IPTVnator-Test/1.0',
                trustedInsecureTlsHosts: ['playlist.local'],
            }),
            // Idea 31: the call now carries the channels to keep — none
            // here, this playlist has no count.
            {}
        );
    });

    // Idea 31 (CHOISIES.md:151): a playlist that comes back with no channel
    // — an expired account, a list emptied of its entries — keeps its channels:
    // nothing is dispatched, and the user is told why.
    it.each([
        [
            'URL',
            { url: 'https://playlist.local/list.m3u' },
            'HOME.PLAYLISTS.PLAYLIST_UPDATE_EMPTY',
        ],
        [
            'file',
            { filePath: 'C:/playlists/list.m3u' },
            'HOME.PLAYLISTS.PLAYLIST_UPDATE_EMPTY_FILE',
        ],
    ])(
        'keeps the channels of a %s playlist that came back empty, and says so',
        async (_kind, source, message) => {
            const playlist = createPlaylistMeta({
                _id: 'playlist-m3u-full',
                title: 'M3U playlist',
                serverUrl: undefined,
                username: undefined,
                password: undefined,
                count: 120,
                ...source,
            });
            playlistRefreshService.refreshPlaylist.mockRejectedValue(
                new PlaylistRefreshEmptyError(120)
            );

            service.refresh(playlist);
            await Promise.resolve();
            await Promise.resolve();
            await Promise.resolve();

            expect(playlistRefreshService.refreshPlaylist).toHaveBeenCalledWith(
                expect.objectContaining({ playlistId: 'playlist-m3u-full' }),
                { previousCount: 120 }
            );
            expect(store.dispatch).not.toHaveBeenCalledWith(
                expect.objectContaining({
                    type: PlaylistActions.updatePlaylist.type,
                })
            );
            expect(snackBar.open).toHaveBeenCalledWith(message, 'CLOSE', {
                duration: 5000,
            });
        }
    );

    // A refreshed M3U that is not one (a web page, a file without its
    // header): the parser refuses it, nothing is replaced, and the user is
    // told why instead of « Erreur lors de la mise à jour… ».
    it.each([
        [
            'URL',
            { url: 'https://playlist.local/list.m3u' },
            'HOME.PLAYLISTS.PLAYLIST_UPDATE_NOT_M3U',
        ],
        [
            'file',
            { filePath: 'C:/playlists/list.m3u' },
            'HOME.PLAYLISTS.PLAYLIST_UPDATE_NOT_M3U_FILE',
        ],
    ])(
        'says that a %s playlist is no longer an M3U, and keeps its channels',
        async (_kind, source, message) => {
            const item = createPlaylistMeta({
                _id: 'playlist-m3u-full',
                title: 'M3U playlist',
                serverUrl: undefined,
                username: undefined,
                password: undefined,
                count: 120,
                ...source,
            });
            playlistRefreshService.refreshPlaylist.mockRejectedValue(
                new Error(
                    "Error invoking remote method 'PLAYLIST_REFRESH': Error: Playlist is not valid"
                )
            );

            service.refresh(item);
            await Promise.resolve();
            await Promise.resolve();
            await Promise.resolve();

            expect(store.dispatch).not.toHaveBeenCalledWith(
                expect.objectContaining({
                    type: PlaylistActions.updatePlaylist.type,
                })
            );
            expect(snackBar.open).toHaveBeenCalledWith(message, 'CLOSE', {
                duration: 5000,
            });
        }
    );

    it('clears active M3U loading before showing a trust-host prompt', async () => {
        routeProvider.set('playlists');
        resolvedPlaylistId.set('playlist-url');
        const playlist = createPlaylistMeta({
            _id: 'playlist-url',
            title: 'URL playlist',
            serverUrl: undefined,
            username: undefined,
            password: undefined,
            url: 'https://playlist.local/list.m3u',
        });
        playlistRefreshService.refreshPlaylist.mockRejectedValue(
            new Error(
                `Error invoking remote method 'PLAYLIST_REFRESH': Error: ${SECURITY_ERROR_PREFIX}${JSON.stringify(
                    {
                        code: ELECTRON_BRIDGE_SECURITY_ERROR_CODES.InvalidTlsCertificate,
                        host: 'playlist.local',
                        message:
                            'Certificate for this playlist host is invalid.',
                    }
                )}`
            )
        );

        service.refresh(playlist);
        await Promise.resolve();
        await Promise.resolve();

        expect(snackBar.open).toHaveBeenCalledWith(
            'HOME.URL_UPLOAD.ERROR_INVALID_TLS',
            'HOME.URL_UPLOAD.TRUST_TLS_HOST',
            { duration: 10000 }
        );
        expect(store.dispatch).toHaveBeenCalledWith(
            ChannelActions.setChannelsLoading({ loading: true })
        );
        expect(store.dispatch).toHaveBeenCalledWith(
            ChannelActions.setChannelsLoading({ loading: false })
        );
    });

    it('treats Xtream playlists as refreshable only when the SQLite data source is available', () => {
        runtime.supportsXtreamSqliteDataSource = true;

        expect(service.canRefresh(createPlaylistMeta())).toBe(true);

        runtime.supportsXtreamSqliteDataSource = false;

        expect(service.canRefresh(createPlaylistMeta())).toBe(false);
    });

    it('stores Xtream restore data before updating playlist meta and navigating', async () => {
        const item = createPlaylistMeta();
        const executionOrder: string[] = [];
        const performanceEvents: RendererPerformancePhaseEvent[] = [];
        setPerformanceHook((event) => {
            performanceEvents.push(event);
            executionOrder.push(event.boundary);
        });
        let confirmPromise: Promise<void> | undefined;
        const dateNowSpy = jest
            .spyOn(Date, 'now')
            .mockReturnValue(1712217600000);
        const originalSetItem = Storage.prototype.setItem;
        const setItemSpy = jest
            .spyOn(Storage.prototype, 'setItem')
            .mockImplementation(function (
                this: Storage,
                key: string,
                value: string
            ) {
                executionOrder.push(
                    key.startsWith('xtream-catalog-restore-')
                        ? 'parkCatalogState'
                        : 'setItem'
                );
                return originalSetItem.call(this, key, value);
            });

        store.dispatch.mockImplementation((action: unknown) => {
            executionOrder.push('dispatch');
            return action;
        });
        router.navigate.mockImplementation((commands: unknown[]) => {
            executionOrder.push('navigate');
            return Promise.resolve(Boolean(commands));
        });
        dialogService.openConfirmDialog.mockImplementation(
            ({ onConfirm }: { onConfirm?: () => Promise<void> }) => {
                confirmPromise = onConfirm?.();
            }
        );

        await startReimport(item);
        await confirmPromise;

        expect(dialogService.openConfirmDialog).toHaveBeenCalledWith(
            expect.objectContaining({
                width: '400px',
            })
        );
        expect(setItemSpy).toHaveBeenCalledWith(
            `xtream-restore-${item._id}`,
            expect.any(String)
        );
        const persistedRestoreState = JSON.parse(
            setItemSpy.mock.calls.find(
                ([key]) => key === `xtream-restore-${item._id}`
            )?.[1] ?? 'null'
        );
        const parkedState = JSON.parse(
            localStorage.getItem(`xtream-catalog-restore-${item._id}`) ?? 'null'
        );
        expect(parkedState).toEqual({
            version: 1,
            generation: null,
            revision: expect.any(String),
            catalogSnapshot: {
                key: `xtream-catalog-restore-${item._id}`,
                generation: null,
            },
            hiddenCategories: [{ xtreamId: 404, categoryType: 'live' }],
            recentlyViewed: [],
            favorites: [],
            playbackPositions: [],
        });
        expect(persistedRestoreState).toEqual({
            hiddenCategories: [{ xtreamId: 404, categoryType: 'live' }],
            favorites: [],
            recentlyViewed: [],
            playbackPositions: [],
            preservePlaybackPositions: true,
            catalogSnapshot: {
                key: `xtream-catalog-restore-${item._id}`,
                generation: parkedState.generation,
            },
        });
        expect(store.dispatch).toHaveBeenCalledWith(
            PlaylistActions.updatePlaylistMeta({
                playlist: { ...item, updateDate: 1712217600000 },
            })
        );
        expect(router.navigate).toHaveBeenCalledWith([
            '/workspace',
            'xtreams',
            item._id,
            'vod',
        ]);
        expect(executionOrder).toEqual([
            'parkCatalogState',
            'setItem',
            'start',
            'dispatch',
            'end',
            'navigate',
        ]);
        expect(
            performanceEvents.map(({ boundary, metadata, outcome, phase }) => ({
                boundary,
                items: metadata?.items,
                outcome,
                phase,
            }))
        ).toEqual([
            {
                boundary: 'start',
                items: 1,
                outcome: undefined,
                phase: 'store.xtream-refresh-meta',
            },
            {
                boundary: 'end',
                items: 1,
                outcome: 'success',
                phase: 'store.xtream-refresh-meta',
            },
        ]);

        setItemSpy.mockRestore();
        dateNowSpy.mockRestore();
    });

    it('sets refresh-preparation state immediately after Xtream refresh confirmation', async () => {
        const item = createPlaylistMeta();
        const refresh = createDeferred<{
            success: boolean;
            favorites: [];
            recentlyViewed: [];
            hiddenCategories: [];
        }>();
        let confirmPromise: Promise<void> | undefined;

        databaseService.deleteXtreamPlaylistContent.mockReturnValue(
            refresh.promise
        );
        dialogService.openConfirmDialog.mockImplementation(
            ({ onConfirm }: { onConfirm?: () => Promise<void> }) => {
                confirmPromise = onConfirm?.();
            }
        );

        await startReimport(item);

        expect(service.refreshPreparation()).toEqual({
            playlistId: item._id,
            operationId: 'xtream-refresh-op',
            phase: 'collecting-user-data',
        });

        refresh.resolve({
            success: true,
            favorites: [],
            recentlyViewed: [],
            hiddenCategories: [],
        });
        await confirmPromise;

        expect(service.refreshPreparation()).toBeNull();
    });

    it('starts the update behind a covered window, which draws no frame', async () => {
        jest.spyOn(window, 'requestAnimationFrame').mockReturnValue(0);
        let confirmPromise: Promise<void> | undefined;
        databaseService.deleteXtreamPlaylistContent.mockResolvedValue({
            success: true,
            favorites: [],
            recentlyViewed: [],
            hiddenCategories: [],
        });
        dialogService.openConfirmDialog.mockImplementation(
            ({ onConfirm }: { onConfirm?: () => Promise<void> }) => {
                confirmPromise = onConfirm?.();
            }
        );

        await startReimport(createPlaylistMeta());
        await confirmPromise;

        expect(
            databaseService.deleteXtreamPlaylistContent
        ).toHaveBeenCalledTimes(1);
    });

    it('updates refresh-preparation phase and progress from worker events', async () => {
        const item = createPlaylistMeta();
        const refresh = createDeferred<{
            success: boolean;
            favorites: [];
            recentlyViewed: [];
            hiddenCategories: [];
        }>();
        let confirmPromise: Promise<void> | undefined;
        // The service awaits its internal paint delay (rAF + setTimeout)
        // before it calls deleteXtreamPlaylistContent, so a fixed sleep here
        // races against real timers under parallel jest load. The mock fires
        // onEvent synchronously and the service applies it to the signal
        // synchronously, so resolving this deferred inside the mock is a
        // deterministic "worker event has been applied" signal.
        const workerEventDelivered = createDeferred<void>();

        databaseService.deleteXtreamPlaylistContent.mockImplementation(
            (
                _playlistId: string,
                options?: {
                    operationId?: string;
                    onEvent?: (event: DbOperationEvent) => void;
                }
            ) => {
                options?.onEvent?.({
                    operation: 'delete-xtream-content',
                    operationId: 'xtream-refresh-op',
                    status: 'progress',
                    phase: 'deleting-content',
                    current: 50,
                    total: 100,
                });
                workerEventDelivered.resolve();

                return refresh.promise;
            }
        );
        dialogService.openConfirmDialog.mockImplementation(
            ({ onConfirm }: { onConfirm?: () => Promise<void> }) => {
                confirmPromise = onConfirm?.();
            }
        );

        await startReimport(item);
        await workerEventDelivered.promise;

        expect(service.refreshPreparation()).toEqual({
            playlistId: item._id,
            operationId: 'xtream-refresh-op',
            phase: 'deleting-content',
            current: 50,
            total: 100,
        });

        refresh.resolve({
            success: true,
            favorites: [],
            recentlyViewed: [],
            hiddenCategories: [],
        });
        await confirmPromise;
    });

    it.each([
        ['abort', createAbortError()],
        ['error', new Error('Refresh failed')],
    ])(
        'clears refresh-preparation state after Xtream refresh %s',
        async (_caseName, error) => {
            const item = createPlaylistMeta();
            const consoleErrorSpy = jest
                .spyOn(console, 'error')
                .mockImplementation();
            const refresh = createDeferred<{
                success: boolean;
                favorites: [];
                recentlyViewed: [];
                hiddenCategories: [];
            }>();
            let confirmPromise: Promise<void> | undefined;

            databaseService.deleteXtreamPlaylistContent.mockReturnValue(
                refresh.promise
            );
            dialogService.openConfirmDialog.mockImplementation(
                ({ onConfirm }: { onConfirm?: () => Promise<void> }) => {
                    confirmPromise = onConfirm?.();
                }
            );

            try {
                await startReimport(item);
                expect(service.refreshPreparation()).not.toBeNull();

                refresh.reject(error);
                await confirmPromise;

                expect(service.refreshPreparation()).toBeNull();
            } finally {
                consoleErrorSpy.mockRestore();
            }
        }
    );

    it('marks the active M3U route as loading before refreshing and clears loading after the update action', async () => {
        const item = createPlaylistMeta({
            _id: 'playlist-1',
            filePath: '/tmp/playlist.m3u',
            serverUrl: undefined,
            url: 'https://example.com/playlist.m3u',
        });
        const refreshedPlaylist = {
            _id: item._id,
            playlist: {
                items: [],
            },
        } as Playlist;
        routeProvider.set('playlists');
        resolvedPlaylistId.set(item._id);
        playlistRefreshService.refreshPlaylist.mockResolvedValue(
            refreshedPlaylist
        );

        service.refresh(item);
        await Promise.resolve();
        await Promise.resolve();

        expect(store.dispatch).toHaveBeenNthCalledWith(
            1,
            ChannelActions.setChannelsLoading({ loading: true })
        );
        expect(store.dispatch).toHaveBeenNthCalledWith(
            2,
            PlaylistActions.updatePlaylist({
                playlist: refreshedPlaylist,
                playlistId: item._id,
                refreshEpg: true,
                operationId: 'playlist-refresh-op',
            })
        );
    });

    it('clears the connectivity guard before deleting the cached Xtream catalog', async () => {
        // This refresh deletes the catalog and then forces a route bootstrap
        // whose status request an open guard would fast-fail — leaving the user
        // with no catalog at all until the cooldown expires.
        const item = {
            _id: 'xtream-guard',
            title: 'Guarded Xtream',
            serverUrl: 'http://panel.example:8080',
            username: 'user',
            password: 'secret',
            macAddress: undefined,
            portalUrl: undefined,
        } as unknown as PlaylistMeta;
        let confirmPromise: Promise<void> | undefined;
        const order: string[] = [];
        dataService.sendIpcEvent.mockImplementation((event: string) => {
            order.push(`ipc:${event}`);
            return Promise.resolve({ success: true });
        });
        databaseService.deleteXtreamPlaylistContent.mockImplementation(() => {
            order.push('deleteXtreamPlaylistContent');
            return Promise.resolve({
                hiddenCategories: [],
                favorites: [],
                recentlyViewed: [],
                sourcePins: [],
            });
        });
        dialogService.openConfirmDialog.mockImplementation(
            ({ onConfirm }: { onConfirm?: () => Promise<void> }) => {
                confirmPromise = onConfirm?.();
            }
        );

        await startReimport(item);
        await confirmPromise;

        expect(order[0]).toBe(`ipc:${CONNECTIVITY_GUARD_RESET}`);
        expect(order).toContain('deleteXtreamPlaylistContent');
        expect(dataService.sendIpcEvent).toHaveBeenCalledWith(
            CONNECTIVITY_GUARD_RESET,
            { url: item.serverUrl }
        );
    });

    it('updates an Xtream account in place: no confirmation, no screen, nothing emptied, the button blocked meanwhile (C216 a)', async () => {
        const item = createPlaylistMeta();
        const update = createDeferred<unknown>();
        dailyRefresh.updateAccount.mockReturnValue(update.promise);

        service.refresh(item);
        await new Promise((resolve) => setTimeout(resolve, 0));

        expect(dailyRefresh.updateAccount).toHaveBeenCalledWith(item);
        expect(service.isRefreshing()).toBe(true);
        expect(service.canRefresh(item)).toBe(false);
        expect(service.refreshPreparation()).toBeNull();

        update.resolve({
            status: 'done',
            outcome: { types: [] },
            updateDate: 77,
            shrunk: [],
            changed: true,
        });
        await new Promise((resolve) => setTimeout(resolve, 0));

        expect(dialogService.openConfirmDialog).not.toHaveBeenCalled();
        expect(
            databaseService.deleteXtreamPlaylistContent
        ).not.toHaveBeenCalled();
        expect(router.navigate).not.toHaveBeenCalled();
        expect(store.dispatch).toHaveBeenCalledWith(
            PlaylistActions.updatePlaylistMeta({
                playlist: { _id: item._id, updateDate: 77 } as PlaylistMeta,
                persist: false,
            })
        );
        expect(snackBar.open.mock.calls.map(([message]) => message)).toEqual([
            'HOME.PLAYLISTS.REFRESH_XTREAM_DIALOG.UPDATING',
            'HOME.PLAYLISTS.REFRESH_XTREAM_DIALOG.UPDATED',
        ]);
        expect(service.isRefreshing()).toBe(false);
        expect(service.canRefresh(item)).toBe(true);

        // Idea 111: the accounts page's own refresh never blocks this button,
        // but the bar's ring says it too.
        const elsewhere = createDeferred<unknown>();
        dailyRefresh.updateAccount.mockReturnValue(elsewhere.promise);
        const run = TestBed.inject(XtreamRefreshFlowService).refresh(item, {
            isBusy: () => false,
            begin: jest.fn(),
            report: jest.fn(),
            end: jest.fn(),
        });
        expect(service.isRefreshing()).toBe(false);
        expect(service.isWorking()).toBe(true);
        elsewhere.resolve({
            status: 'done',
            outcome: { types: [] },
            updateDate: 78,
            shrunk: [],
            changed: false,
        });
        await run;
        expect(service.isWorking()).toBe(false);
    });

    it("stays blocked while the day's update runs from the launch", () => {
        const item = createPlaylistMeta();
        dailyRefresh.isUpdating.mockImplementation(
            (id: string) => id === item._id
        );

        expect(service.canRefresh(item)).toBe(false);
        expect(service.isBlocked(item._id)).toBe(true);
        expect(service.isSourceBusy(item._id)).toBe(true);
        service.refresh(item);
        expect(dailyRefresh.updateAccount).not.toHaveBeenCalled();
    });
});
