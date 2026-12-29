import { XtreamDeferredCatalogRestoreService } from '@iptvnator/services/xtream-catalog-restore';
import { TestBed } from '@angular/core/testing';
import { MatSnackBar } from '@angular/material/snack-bar';
import { Router } from '@angular/router';
import { Store } from '@ngrx/store';
import { TranslateService } from '@ngx-translate/core';
import { Subject } from 'rxjs';
import { DialogService } from '@iptvnator/ui/components';
import {
    DataService,
    DatabaseService,
    DbOperationEvent,
    PlaybackPositionService,
    SourceActivityService,
} from '@iptvnator/services';
import { XtreamDailyRefreshService } from '@iptvnator/services/xtream-daily-refresh';
import {
    CONNECTIVITY_GUARD_RESET,
    PlaylistMeta,
} from '@iptvnator/shared/interfaces';
import {
    XtreamRefreshFlowService,
    type XtreamRefreshProgressReporter,
    type XtreamRefreshRun,
} from './xtream-refresh-flow.service';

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
        serverUrl: 'http://panel.example:8080',
        username: 'demo',
        password: 'secret',
        ...overrides,
    } as PlaylistMeta;
}

/** What the database holds of the account, type by type. */
const titles = (
    held: Partial<Record<'live' | 'movie' | 'series', number>>
) => ({ live: 0, movie: 0, series: 0, ...held });

/**
 * Records the reporter contract as the flow exercises it. `overrides` replaces
 * individual hooks — notably `isBusy`, and `waitForVisibleProgress`, which the
 * sources page deliberately does not implement.
 */
function createReporter(
    overrides: Partial<XtreamRefreshProgressReporter> = {}
) {
    const calls: string[] = [];
    const runs: XtreamRefreshRun[] = [];
    const events: DbOperationEvent[] = [];

    const reporter: XtreamRefreshProgressReporter = {
        isBusy: () => false,
        begin: (run) => {
            calls.push('begin');
            runs.push(run);
        },
        report: (run, event) => {
            calls.push('report');
            runs.push(run);
            events.push(event);
        },
        end: (run) => {
            calls.push('end');
            runs.push(run);
        },
        ...overrides,
    };

    return { reporter, calls, runs, events };
}

describe('XtreamRefreshFlowService', () => {
    let service: XtreamRefreshFlowService;
    let confirmPromise: Promise<void> | undefined;
    let order: string[];
    let databaseService: {
        restoreXtreamFavoriteSnapshots: jest.Mock;
        readAppState: jest.Mock;
        setAppState: jest.Mock;
        getXtreamImportStatus: jest.Mock;
        getAllXtreamCategories: jest.Mock;
        createOperationId: jest.Mock;
        deleteXtreamPlaylistContent: jest.Mock;
        updateXtreamPlaylistDetails: jest.Mock;
        hasXtreamContent: jest.Mock;
        hasXtreamCategories: jest.Mock;
        countContent: jest.Mock;
    };
    let dataService: { sendIpcEvent: jest.Mock };
    let dialogService: { openConfirmDialog: jest.Mock };
    let playbackPositionService: { getAllPlaybackPositions: jest.Mock };
    let router: { navigate: jest.Mock; url?: string };
    let snackBar: { open: jest.Mock };
    let store: { dispatch: jest.Mock };
    let dailyRefresh: { updateAccount: jest.Mock; isUpdating: jest.Mock };

    beforeEach(() => {
        localStorage.clear();
        confirmPromise = undefined;
        order = [];
        dailyRefresh = {
            updateAccount: jest.fn(),
            isUpdating: jest.fn(() => false),
        };

        databaseService = {
            readAppState: jest.fn().mockResolvedValue({ value: null }),
            setAppState: jest.fn().mockResolvedValue(true),
            getXtreamImportStatus: jest.fn().mockResolvedValue('completed'),
            getAllXtreamCategories: jest.fn().mockResolvedValue([]),
            restoreXtreamFavoriteSnapshots: jest.fn(() => {
                order.push('save-favorites');
                return Promise.resolve();
            }),
            createOperationId: jest.fn((prefix: string) => `${prefix}-op`),
            deleteXtreamPlaylistContent: jest.fn(() => {
                order.push('delete');
                return Promise.resolve({
                    success: true,
                    favorites: [],
                    recentlyViewed: [],
                    hiddenCategories: [],
                });
            }),
            updateXtreamPlaylistDetails: jest.fn().mockResolvedValue(true),
            hasXtreamContent: jest.fn().mockResolvedValue(false),
            hasXtreamCategories: jest.fn().mockResolvedValue(false),
            countContent: jest.fn().mockResolvedValue(titles({})),
        };
        dataService = {
            sendIpcEvent: jest.fn((event: string) => {
                order.push(`ipc:${event}`);
                return Promise.resolve({ success: true });
            }),
        };
        dialogService = {
            openConfirmDialog: jest.fn(
                ({ onConfirm }: { onConfirm?: () => Promise<void> }) => {
                    confirmPromise = onConfirm?.();
                }
            ),
        };
        playbackPositionService = {
            getAllPlaybackPositions: jest.fn().mockResolvedValue([]),
        };
        router = { navigate: jest.fn().mockResolvedValue(true) };
        snackBar = { open: jest.fn() };
        store = { dispatch: jest.fn() };

        TestBed.configureTestingModule({
            providers: [
                XtreamRefreshFlowService,
                { provide: Router, useValue: router },
                { provide: Store, useValue: store },
                {
                    provide: TranslateService,
                    useValue: { instant: jest.fn((key: string) => key) },
                },
                { provide: MatSnackBar, useValue: snackBar },
                { provide: DialogService, useValue: dialogService },
                { provide: DatabaseService, useValue: databaseService },
                { provide: DataService, useValue: dataService },
                {
                    provide: PlaybackPositionService,
                    useValue: playbackPositionService,
                },
                { provide: XtreamDailyRefreshService, useValue: dailyRefresh },
            ],
        });

        service = TestBed.inject(XtreamRefreshFlowService);
    });

    afterEach(() => {
        jest.restoreAllMocks();
        localStorage.clear();
    });

    it('journals ordinary selective refresh before deleting and parks cache-only recovery', async () => {
        service.confirmAndRefresh(
            createPlaylistMeta({ xtreamContentTypes: ['movie'] }),
            createReporter().reporter
        );
        await confirmPromise;
        expect(databaseService.setAppState).toHaveBeenCalledWith(
            'xtream-history-recovery:playlist-1',
            expect.any(String)
        );
        expect(
            databaseService.setAppState.mock.invocationCallOrder[0]
        ).toBeLessThan(
            databaseService.deleteXtreamPlaylistContent.mock
                .invocationCallOrder[0]
        );
        expect(
            JSON.parse(localStorage.getItem('xtream-restore-playlist-1')!)
        ).toEqual(
            expect.objectContaining({
                preservePlaybackPositions: true,
                catalogSnapshot: expect.objectContaining({ generation: null }),
            })
        );
        expect(
            playbackPositionService.getAllPlaybackPositions
        ).not.toHaveBeenCalled();
    });

    it('retains the old catalog if native recovery cannot be registered', async () => {
        databaseService.setAppState.mockResolvedValue(false);
        jest.spyOn(console, 'error').mockImplementation(() => undefined);
        service.confirmAndRefresh(
            createPlaylistMeta(),
            createReporter().reporter
        );
        await confirmPromise;
        expect(
            databaseService.deleteXtreamPlaylistContent
        ).not.toHaveBeenCalled();
        expect(router.navigate).not.toHaveBeenCalled();
    });

    it('retains the old catalog if recovery cannot be parked before deletion', async () => {
        jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
            throw new Error('storage unavailable');
        });
        jest.spyOn(console, 'error').mockImplementation(() => undefined);
        service.confirmAndRefresh(
            createPlaylistMeta(),
            createReporter().reporter
        );
        await confirmPromise;
        expect(
            databaseService.deleteXtreamPlaylistContent
        ).not.toHaveBeenCalled();
    });

    it('preserves a pending explicit archive instead of replacing it with a cache snapshot', async () => {
        const archive = {
            favorites: [],
            hiddenCategories: [],
            recentlyViewed: [
                { contentType: 'movie', xtreamId: 22, viewedAt: 'archive' },
            ],
            playbackPositions: [
                { contentXtreamId: 22, contentType: 'vod', positionSeconds: 9 },
            ],
        };
        localStorage.setItem(
            'xtream-restore-playlist-1',
            JSON.stringify(archive)
        );
        service.confirmAndRefresh(
            createPlaylistMeta(),
            createReporter().reporter
        );
        await confirmPromise;
        expect(databaseService.setAppState).toHaveBeenCalledWith(
            'xtream-history-recovery:playlist-1',
            ''
        );
        expect(
            JSON.parse(localStorage.getItem('xtream-restore-playlist-1')!)
        ).toEqual(archive);
    });

    it('retains current visibility when restarting an older cache recovery', async () => {
        localStorage.setItem(
            'xtream-restore-playlist-1',
            JSON.stringify({
                favorites: [],
                playbackPositions: [],
                preservePlaybackPositions: true,
                hiddenCategories: [{ categoryType: 'live', xtreamId: 1 }],
                recentlyViewed: [],
            })
        );
        databaseService.getAllXtreamCategories.mockImplementation(
            async (_id, type) =>
                type === 'live'
                    ? [{ type: 'live', xtream_id: 1, hidden: false }]
                    : []
        );
        service.confirmAndRefresh(
            createPlaylistMeta(),
            createReporter().reporter
        );
        await confirmPromise;
        expect(
            JSON.parse(localStorage.getItem('xtream-restore-playlist-1')!)
                .hiddenCategories
        ).toEqual([]);
        expect(databaseService.deleteXtreamPlaylistContent).toHaveBeenCalled();
    });

    it('registers still-dormant owned history when a pending refresh has no active native journal', async () => {
        const deferred = new XtreamDeferredCatalogRestoreService();
        deferred.prepare(
            'playlist-1',
            {
                favorites: [],
                hiddenCategories: [],
                playbackPositions: [],
                recentlyViewed: [
                    {
                        contentType: 'series',
                        xtreamId: 33,
                        viewedAt: 'dormant',
                    },
                ],
            },
            []
        );
        const snapshot = deferred.getSnapshot('playlist-1');
        localStorage.setItem(
            'xtream-restore-playlist-1',
            JSON.stringify({
                favorites: [],
                hiddenCategories: [],
                playbackPositions: [],
                recentlyViewed: [],
                preservePlaybackPositions: true,
                catalogSnapshot: {
                    key: snapshot.key,
                    generation: snapshot.generation,
                },
            })
        );
        service.confirmAndRefresh(
            createPlaylistMeta(),
            createReporter().reporter
        );
        await confirmPromise;
        expect(
            JSON.parse(databaseService.setAppState.mock.calls[0][1])
                .recentlyViewed
        ).toEqual([
            { contentType: 'series', xtreamId: 33, viewedAt: 'dormant' },
        ]);
    });

    it('converts legacy pending favorites before deleting or replacing the old catalog', async () => {
        localStorage.setItem(
            'xtream-restore-playlist-1',
            JSON.stringify({
                favorites: [{ contentType: 'movie', xtreamId: 7 }],
                hiddenCategories: [],
                recentlyViewed: [],
                playbackPositions: [],
            })
        );
        service.confirmAndRefresh(
            createPlaylistMeta(),
            createReporter().reporter
        );
        await confirmPromise;
        expect(
            databaseService.restoreXtreamFavoriteSnapshots
        ).toHaveBeenCalledWith(
            'playlist-1',
            [{ contentType: 'movie', xtreamId: 7 }],
            undefined
        );
        expect(order.indexOf('save-favorites')).toBeLessThan(
            order.indexOf('delete')
        );
    });

    it('preserves legacy pending state and the catalog when durable conversion fails', async () => {
        const pending = JSON.stringify({
            favorites: [{ contentType: 'movie', xtreamId: 7 }],
        });
        localStorage.setItem('xtream-restore-playlist-1', pending);
        databaseService.restoreXtreamFavoriteSnapshots.mockRejectedValue(
            new Error('SQLite unavailable')
        );
        jest.spyOn(console, 'error').mockImplementation(() => undefined);
        service.confirmAndRefresh(
            createPlaylistMeta(),
            createReporter().reporter
        );
        await confirmPromise;
        expect(
            databaseService.deleteXtreamPlaylistContent
        ).not.toHaveBeenCalled();
        expect(localStorage.getItem('xtream-restore-playlist-1')).toBe(pending);
    });

    it('ignores a confirmation that arrives while the playlist is already busy', async () => {
        const { reporter, calls } = createReporter({ isBusy: () => true });

        service.confirmAndRefresh(createPlaylistMeta(), reporter);
        await confirmPromise;

        expect(calls).toEqual([]);
        expect(databaseService.createOperationId).not.toHaveBeenCalled();
        expect(
            databaseService.deleteXtreamPlaylistContent
        ).not.toHaveBeenCalled();
        expect(dataService.sendIpcEvent).not.toHaveBeenCalled();
    });

    it('holds the source in the shared registry for the run, and skips a held one', async () => {
        const activity = TestBed.inject(SourceActivityService);
        const item = createPlaylistMeta();
        let heldDuringDelete = false;
        let runningDuringDelete = false;
        let workingDuringDelete = false;
        // Read before the deletion, which sends the statuses back to 'idle'.
        let hadCatalogAtDelete = false;
        databaseService.deleteXtreamPlaylistContent.mockImplementationOnce(
            () => {
                workingDuringDelete = service.isWorking();
                hadCatalogAtDelete = activity.hadCatalog(item._id);
                heldDuringDelete = activity.isBusy(item._id);
                runningDuringDelete = service.isRunning(item._id);
                return Promise.resolve({
                    success: true,
                    favorites: [],
                    recentlyViewed: [],
                    hiddenCategories: [],
                });
            }
        );
        service.confirmAndRefresh(item, createReporter().reporter);
        await confirmPromise;
        expect(heldDuringDelete).toBe(true);
        expect(runningDuringDelete).toBe(true);
        expect(workingDuringDelete).toBe(true);
        expect(hadCatalogAtDelete).toBe(true);
        expect(activity.isBusy(item._id)).toBe(false);
        expect(service.isRunning(item._id)).toBe(false);
        expect(service.isWorking()).toBe(false);

        // A delete or another refresh already holds it: nothing runs.
        const release = activity.begin([item._id]);
        const second = createReporter();
        service.confirmAndRefresh(item, second.reporter);
        await confirmPromise;
        expect(second.calls).toEqual([]);
        expect(
            databaseService.deleteXtreamPlaylistContent
        ).toHaveBeenCalledTimes(1);
        release();
    });

    it('serializes destructive runs for one playlist across entry points', async () => {
        const item = createPlaylistMeta();
        const confirms: Array<Promise<void> | undefined> = [];
        let deleteStarted!: () => void;
        const deleteHasStarted = new Promise<void>((resolve) => {
            deleteStarted = resolve;
        });
        let releaseDelete!: (state: unknown) => void;
        const deleteSettles = new Promise((resolve) => {
            releaseDelete = resolve;
        });

        databaseService.deleteXtreamPlaylistContent.mockImplementation(() => {
            order.push('delete');
            deleteStarted();
            return deleteSettles;
        });
        dialogService.openConfirmDialog.mockImplementation(
            ({ onConfirm }: { onConfirm?: () => Promise<void> }) => {
                confirms.push(onConfirm?.());
            }
        );

        const header = createReporter();
        const sourcesRow = createReporter();

        service.confirmAndRefresh(item, header.reporter);
        await deleteHasStarted;

        // The row's reporter honestly reports "not busy": it tracks its own id
        // set and never saw the header action start. Only the flow can refuse
        // this, and it would park an already-emptied catalog over the first
        // run's snapshot.
        const observedBeforeSecondConfirm = [...order];
        service.confirmAndRefresh(item, sourcesRow.reporter);
        await Promise.resolve();

        // Rejected before the connectivity-guard reset, not merely before the
        // delete: the reset is what re-opens the host after the failures that
        // led here, so a second one inside the first run's window would clear
        // evidence on behalf of a run that is not allowed to proceed. The
        // refused call must therefore add nothing at all.
        expect(order).toEqual(observedBeforeSecondConfirm);
        expect(order).toEqual([`ipc:${CONNECTIVITY_GUARD_RESET}`, 'delete']);
        expect(sourcesRow.calls).toEqual([]);
        expect(
            databaseService.deleteXtreamPlaylistContent
        ).toHaveBeenCalledTimes(1);
        expect(dataService.sendIpcEvent).toHaveBeenCalledTimes(1);

        releaseDelete({
            success: true,
            favorites: [],
            recentlyViewed: [],
            hiddenCategories: [],
        });
        await Promise.all(confirms);

        expect(header.calls).toEqual(['begin', 'end']);

        // The block lifts with the run: a refresh that already finished must
        // not strand the playlist.
        service.confirmAndRefresh(item, sourcesRow.reporter);
        await confirms[confirms.length - 1];

        expect(sourcesRow.calls).toEqual(['begin', 'end']);
        expect(
            databaseService.deleteXtreamPlaylistContent
        ).toHaveBeenCalledTimes(2);
    });

    it('marks the run busy before the guard reset and any destructive work', async () => {
        const { reporter, runs } = createReporter({
            begin: (run) => {
                order.push('begin');
                runs.push(run);
            },
        });

        service.confirmAndRefresh(createPlaylistMeta(), reporter);

        // Everything up to the first await has run: the reporter is already
        // busy (so an entry point rendering from `begin()` can paint) and the
        // guard reset is already on the wire, while nothing destructive has
        // started. `resetHostConnectivityGuard` dispatches its IPC
        // synchronously and only awaits the reply, hence the reset appearing
        // here rather than after the first tick.
        expect(order).toEqual(['begin', `ipc:${CONNECTIVITY_GUARD_RESET}`]);
        expect(runs[0]).toEqual({
            playlistId: 'playlist-1',
            operationId: 'xtream-refresh-op',
            mode: 'reimport',
        });
        expect(
            databaseService.deleteXtreamPlaylistContent
        ).not.toHaveBeenCalled();

        await confirmPromise;
    });

    it('resets the connectivity guard, then waits for the reporter, then deletes', async () => {
        const { reporter } = createReporter({
            waitForVisibleProgress: () => {
                order.push('wait');
                return Promise.resolve();
            },
        });
        const item = createPlaylistMeta();

        service.confirmAndRefresh(item, reporter);
        await confirmPromise;

        expect(order).toEqual([
            `ipc:${CONNECTIVITY_GUARD_RESET}`,
            'wait',
            'delete',
        ]);
        expect(dataService.sendIpcEvent).toHaveBeenCalledWith(
            CONNECTIVITY_GUARD_RESET,
            { url: item.serverUrl }
        );
    });

    it.each<{
        types: PlaylistMeta['xtreamContentTypes'];
        section: string | null;
    }>([
        { types: ['live'], section: 'live' },
        { types: ['series'], section: 'series' },
        { types: ['series', 'live'], section: 'live' },
        { types: ['series', 'movie', 'live'], section: 'vod' },
        { types: [], section: null },
    ])(
        'returns to an enabled section after refreshing $types',
        async ({ types, section }) => {
            const { reporter } = createReporter();
            const item = { ...createPlaylistMeta(), xtreamContentTypes: types };
            service.confirmAndRefresh(item, reporter);
            await confirmPromise;
            expect(router.navigate).toHaveBeenCalledWith([
                '/workspace',
                'xtreams',
                item._id,
                ...(section ? [section] : []),
            ]);
        }
    );

    // Aurora (T-1, 19 nov. 2026) : « Rafraîchir » est aussi dans les barres de Séries et de Direct ; après la mise à jour,
    // on reste sur l'écran d'où l'on a rafraîchi, s'il est actif pour ce compte — sinon la 1re section, comme avant.
    it.each<{
        from: (id: string) => string;
        types: PlaylistMeta['xtreamContentTypes'];
        section: string | null;
    }>([
        {
            from: (id) => `/workspace/xtreams/${id}/series`,
            types: ['movie', 'series', 'live'],
            section: 'series',
        },
        {
            from: (id) => `/workspace/xtreams/${id}/live?q=news`,
            types: ['movie', 'series', 'live'],
            section: 'live',
        },
        {
            from: (id) => `/workspace/xtreams/${id}/vod/99/123`,
            types: ['live', 'movie'],
            section: 'vod',
        },
        {
            from: (id) => `/workspace/xtreams/${id}/series`,
            types: ['movie', 'live'],
            section: 'vod',
        },
        {
            from: () => '/workspace/xtreams/une-autre/series',
            types: ['movie', 'series'],
            section: 'vod',
        },
        {
            from: () => '/workspace/sources',
            types: ['series', 'live'],
            section: 'live',
        },
        {
            from: (id) => `/workspace/xtreams/${id}/favorites`,
            types: ['movie', 'series'],
            section: 'vod',
        },
    ])(
        'stays on the section it was refreshed from: $section after $types',
        async ({ from, types, section }) => {
            const { reporter } = createReporter();
            const item = { ...createPlaylistMeta(), xtreamContentTypes: types };
            router.url = from(item._id);
            service.confirmAndRefresh(item, reporter);
            await confirmPromise;
            expect(router.navigate).toHaveBeenCalledWith([
                '/workspace',
                'xtreams',
                item._id,
                ...(section ? [section] : []),
            ]);
        }
    );

    it('completes for a reporter that implements no paint hook', async () => {
        const { reporter, calls } = createReporter();
        const item = createPlaylistMeta();

        service.confirmAndRefresh(item, reporter);
        await confirmPromise;

        expect(order).toEqual([`ipc:${CONNECTIVITY_GUARD_RESET}`, 'delete']);
        expect(calls).toEqual(['begin', 'end']);
        expect(router.navigate).toHaveBeenCalledWith([
            '/workspace',
            'xtreams',
            item._id,
            'vod',
        ]);
    });

    it('forwards delete progress to the reporter under the same run', async () => {
        const { reporter, events, runs } = createReporter();
        const progressEvent: DbOperationEvent = {
            operation: 'delete-xtream-content',
            operationId: 'xtream-refresh-op',
            status: 'progress',
            phase: 'deleting-content',
            current: 50,
            total: 100,
        };
        databaseService.deleteXtreamPlaylistContent.mockImplementation(
            (
                _playlistId: string,
                options?: {
                    operationId?: string;
                    onEvent?: (event: DbOperationEvent) => void;
                }
            ) => {
                options?.onEvent?.(progressEvent);
                return Promise.resolve({
                    success: true,
                    favorites: [],
                    recentlyViewed: [],
                    hiddenCategories: [],
                });
            }
        );

        service.confirmAndRefresh(createPlaylistMeta(), reporter);
        await confirmPromise;

        expect(events).toEqual([progressEvent]);
        // Every hook sees the same run, so a reporter can scope its state to
        // this operation and ignore events from an older one.
        expect(new Set(runs.map(({ operationId }) => operationId))).toEqual(
            new Set(['xtream-refresh-op'])
        );
    });

    it('ends the run without an error toast when the delete is aborted', async () => {
        const { reporter, calls } = createReporter();
        databaseService.deleteXtreamPlaylistContent.mockRejectedValue(
            createAbortError()
        );

        service.confirmAndRefresh(createPlaylistMeta(), reporter);
        await confirmPromise;

        expect(calls).toEqual(['begin', 'end']);
        expect(snackBar.open).not.toHaveBeenCalledWith(
            'HOME.PLAYLISTS.REFRESH_XTREAM_DIALOG.ERROR',
            undefined,
            { duration: 3000 }
        );
        expect(router.navigate).not.toHaveBeenCalled();
    });

    it('reports a failed delete and still ends the run', async () => {
        const consoleErrorSpy = jest
            .spyOn(console, 'error')
            .mockImplementation();
        const { reporter, calls } = createReporter();
        databaseService.deleteXtreamPlaylistContent.mockRejectedValue(
            new Error('Refresh failed')
        );

        service.confirmAndRefresh(createPlaylistMeta(), reporter);
        await confirmPromise;

        expect(calls).toEqual(['begin', 'end']);
        expect(snackBar.open).toHaveBeenCalledWith(
            'HOME.PLAYLISTS.REFRESH_XTREAM_DIALOG.ERROR',
            undefined,
            { duration: 3000 }
        );
        expect(router.navigate).not.toHaveBeenCalled();
        expect(consoleErrorSpy).toHaveBeenCalled();
    });

    describe('refresh — « Actualiser », the update in place (C216 a)', () => {
        it('hands over to the re-import, which asks first, only for a restore, nothing imported, or an older main process', async () => {
            const answers = [
                { status: 'skipped', reason: 'restore' },
                { status: 'skipped', reason: 'not-imported' },
                { status: 'unsupported' },
                { status: 'skipped', reason: 'busy' },
                { status: 'skipped', reason: 'not-xtream' },
            ];
            const { reporter, runs } = createReporter();
            for (const answer of answers) {
                dailyRefresh.updateAccount.mockResolvedValueOnce(answer);
                await service.refresh(createPlaylistMeta(), reporter);
                await confirmPromise;
                confirmPromise = undefined;
            }

            expect(dialogService.openConfirmDialog).toHaveBeenCalledTimes(3);
            expect(new Set(runs.map(({ mode }) => mode))).toEqual(
                new Set(['update', 'reimport'])
            );
        });

        it('says when a list could not be read, and when it failed, with the error name only in the log', async () => {
            const consoleErrorSpy = jest
                .spyOn(console, 'error')
                .mockImplementation();
            const { reporter, calls } = createReporter();
            dailyRefresh.updateAccount
                .mockResolvedValueOnce({
                    status: 'done',
                    outcome: { types: [] },
                    shrunk: [],
                    changed: false,
                })
                .mockRejectedValueOnce(
                    new TypeError('http://demo:secret@panel/player_api.php')
                );

            await service.refresh(createPlaylistMeta(), reporter);
            await service.refresh(createPlaylistMeta(), reporter);

            expect(calls).toEqual(['begin', 'end', 'begin', 'end']);
            expect(
                snackBar.open.mock.calls.map(([message]) => message)
            ).toEqual([
                'HOME.PLAYLISTS.REFRESH_XTREAM_DIALOG.UPDATING',
                'HOME.PLAYLISTS.REFRESH_XTREAM_DIALOG.NOT_READ',
                'HOME.PLAYLISTS.REFRESH_XTREAM_DIALOG.UPDATING',
                'HOME.PLAYLISTS.REFRESH_XTREAM_DIALOG.ERROR',
            ]);
            // No day saved for a list not read: the store is left alone.
            expect(store.dispatch).not.toHaveBeenCalled();
            expect(JSON.stringify(consoleErrorSpy.mock.calls)).not.toContain(
                'secret'
            );
            expect(dialogService.openConfirmDialog).not.toHaveBeenCalled();
            expect(
                databaseService.deleteXtreamPlaylistContent
            ).not.toHaveBeenCalled();
        });

        it('updates in place, asks nothing and leaves alone a type unticked since its import that still holds its catalog (C597 B)', async () => {
            const working: boolean[] = [];
            const { reporter, runs } = createReporter();
            const item = createPlaylistMeta({ xtreamContentTypes: ['movie'] });
            // Films ticked; Direct unticked, its channels still stored.
            databaseService.countContent.mockResolvedValue(
                titles({ live: 40, movie: 12 })
            );
            dailyRefresh.updateAccount.mockImplementation(async () => {
                working.push(service.isWorking());
                return {
                    status: 'done',
                    outcome: { types: [] },
                    updateDate: 1,
                    shrunk: [],
                    changed: false,
                };
            });

            // The next one too: it used to ask again every time.
            await service.refresh(item, reporter);
            await service.refresh(item, reporter);
            // The bar's ring lasts as long as the update (idea 111).
            expect(working).toEqual([true, true]);
            expect(service.isWorking()).toBe(false);

            expect(dailyRefresh.updateAccount.mock.calls).toEqual([
                [item],
                [item],
            ]);
            expect(dialogService.openConfirmDialog).not.toHaveBeenCalled();
            expect(
                databaseService.deleteXtreamPlaylistContent
            ).not.toHaveBeenCalled();
            expect(router.navigate).not.toHaveBeenCalled();
            // Its titles are not even counted.
            expect(databaseService.countContent).not.toHaveBeenCalled();
            expect(new Set(runs.map(({ mode }) => mode))).toEqual(
                new Set(['update'])
            );
        });

        it('says there is nothing to update with nothing ticked: nothing asked, read or emptied, the button never held (C597 B)', async () => {
            const { reporter, calls } = createReporter();
            // Every type unticked since its import, all still stored.
            databaseService.countContent.mockResolvedValue(
                titles({ live: 40, movie: 12, series: 9 })
            );
            // What the update answers when no type is ticked.
            dailyRefresh.updateAccount.mockResolvedValue({
                status: 'skipped',
                reason: 'not-imported',
            });

            await service.refresh(
                createPlaylistMeta({ xtreamContentTypes: [] }),
                reporter
            );

            expect(snackBar.open.mock.calls).toEqual([
                [
                    'HOME.PLAYLISTS.REFRESH_XTREAM_DIALOG.NOTHING_SELECTED',
                    undefined,
                    { duration: 6000 },
                ],
            ]);
            expect(calls).toEqual([]);
            expect(dailyRefresh.updateAccount).not.toHaveBeenCalled();
            expect(dialogService.openConfirmDialog).not.toHaveBeenCalled();
            expect(
                databaseService.deleteXtreamPlaylistContent
            ).not.toHaveBeenCalled();
            expect(router.navigate).not.toHaveBeenCalled();
        });

        it('stays in place while a backup’s history or hidden categories wait for their items: the update applies them (C219 b)', async () => {
            const { reporter } = createReporter();
            const item = createPlaylistMeta();
            dailyRefresh.updateAccount.mockResolvedValue({
                status: 'done',
                outcome: { types: [] },
                updateDate: 1,
                shrunk: [],
                changed: false,
            });
            const { key } = TestBed.inject(
                XtreamDeferredCatalogRestoreService
            ).getSnapshot(item._id);
            const dormant = (state: object) =>
                localStorage.setItem(
                    key,
                    JSON.stringify({
                        version: 1,
                        generation: 'g',
                        favorites: [],
                        playbackPositions: [],
                        hiddenCategories: [],
                        recentlyViewed: [],
                        ...state,
                    })
                );

            dormant({
                recentlyViewed: [
                    {
                        contentType: 'movie',
                        xtreamId: 7,
                        viewedAt: '2026-01-01T00:00:00.000Z',
                    },
                ],
            });
            await service.refresh(item, reporter);
            expect(dailyRefresh.updateAccount).toHaveBeenCalledTimes(1);

            dormant({
                hiddenCategories: [{ categoryType: 'movies', xtreamId: 9 }],
            });
            await service.refresh(item, reporter);
            expect(dailyRefresh.updateAccount).toHaveBeenCalledTimes(2);

            // Empty, or unreadable (never touched in place): in place too.
            dormant({});
            await service.refresh(item, reporter);
            localStorage.setItem(key, '{bad');
            await service.refresh(item, reporter);
            expect(dailyRefresh.updateAccount).toHaveBeenCalledTimes(4);
            expect(dialogService.openConfirmDialog).not.toHaveBeenCalled();
            expect(
                databaseService.deleteXtreamPlaylistContent
            ).not.toHaveBeenCalled();
            expect(localStorage.getItem(key)).toBe('{bad');
        });

        describe('a ticked type whose import did not finish (C220 b)', () => {
            const dialogKey = (name: string) =>
                `HOME.PLAYLISTS.REFRESH_XTREAM_DIALOG.${name}`;
            const updatedInPlace = () => ({
                status: 'done',
                outcome: { types: [] },
                updateDate: 1,
                shrunk: [],
                changed: false,
            });
            const emptiedTypes = () =>
                databaseService.deleteXtreamPlaylistContent.mock.calls.map(
                    ([, options]) => options.contentTypes
                );
            // Films finished; Direct left with this status.
            const directLeft = (status: string) =>
                databaseService.getXtreamImportStatus.mockImplementation(
                    (_id: string, type: string) =>
                        Promise.resolve(type === 'live' ? status : 'completed')
                );

            // « importing »: left by an app closed in the middle of it.
            it.each(['failed', 'cancelled', 'idle', 'importing'] as const)(
                'imports a type left « %s » on its own: no confirmation, the finished catalog updated in place and never emptied',
                async (status) => {
                    const { reporter, calls, runs } = createReporter();
                    const item = createPlaylistMeta({
                        xtreamContentTypes: ['live', 'movie'],
                    });
                    directLeft(status);
                    // A failed or stopped import kept what it had saved of
                    // Direct; one that never ran saved nothing.
                    const leftovers = status !== 'idle';
                    databaseService.hasXtreamCategories.mockImplementation(
                        (_id: string, type: string) =>
                            Promise.resolve(leftovers && type === 'live')
                    );
                    dailyRefresh.updateAccount.mockResolvedValueOnce(
                        updatedInPlace()
                    );
                    localStorage.setItem(
                        'xtream-init-cancelled:playlist-1',
                        'true'
                    );
                    const prepare = jest.spyOn(
                        TestBed.inject(XtreamDeferredCatalogRestoreService),
                        'prepare'
                    );

                    await service.refresh(item, reporter);

                    expect(
                        dialogService.openConfirmDialog
                    ).not.toHaveBeenCalled();
                    // Films updated in place first, as when all is finished.
                    expect(dailyRefresh.updateAccount.mock.calls).toEqual([
                        [item],
                    ]);
                    // Only Direct's leftovers are emptied, never Films.
                    expect(emptiedTypes()).toEqual(leftovers ? [['live']] : []);
                    if (leftovers) {
                        // Their user data parked before anything is deleted.
                        expect(
                            databaseService.setAppState
                        ).toHaveBeenCalledWith(
                            'xtream-history-recovery:playlist-1',
                            expect.any(String)
                        );
                        expect(
                            databaseService.setAppState.mock
                                .invocationCallOrder[0]
                        ).toBeLessThan(
                            databaseService.deleteXtreamPlaylistContent.mock
                                .invocationCallOrder[0]
                        );
                        expect(
                            localStorage.getItem('xtream-restore-playlist-1')
                        ).not.toBeNull();
                        // Parked for Direct alone: Films is not emptied.
                        expect(prepare.mock.calls[0]?.[2]).toEqual(['live']);
                    } else {
                        // Nothing to empty: nothing parked either.
                        expect(prepare).not.toHaveBeenCalled();
                        expect(
                            databaseService.setAppState
                        ).not.toHaveBeenCalled();
                        expect(
                            localStorage.getItem('xtream-restore-playlist-1')
                        ).toBeNull();
                    }
                    // A new day re-opens the account on its route, on Direct,
                    // a stopped import no longer holding it back.
                    const { updateDate } =
                        databaseService.updateXtreamPlaylistDetails.mock
                            .calls[0][0];
                    expect(updateDate).toEqual(expect.any(Number));
                    expect(
                        store.dispatch.mock.calls.at(-1)?.[0].playlist
                    ).toEqual({ ...item, updateDate });
                    expect(router.navigate).toHaveBeenCalledWith([
                        '/workspace',
                        'xtreams',
                        item._id,
                        'live',
                    ]);
                    expect(
                        localStorage.getItem('xtream-init-cancelled:playlist-1')
                    ).toBeNull();
                    expect(calls).toEqual(['begin', 'end', 'begin', 'end']);
                    expect(runs.map(({ mode }) => mode)).toEqual([
                        'update',
                        'update',
                        'reimport',
                        'reimport',
                    ]);
                    // Not « up to date » while Direct is still to import.
                    expect(
                        snackBar.open.mock.calls.map(([message]) => message)
                    ).toEqual([dialogKey('UPDATING'), dialogKey('STARTED')]);
                }
            );

            it('imports only that type again, and asks nothing, when an unticked type still holds its catalog besides (C597 B)', async () => {
                const { reporter } = createReporter();
                const item = createPlaylistMeta({
                    xtreamContentTypes: ['movie', 'series'],
                });
                // Direct unticked but still stored; Films failed; Séries
                // finished.
                databaseService.countContent.mockResolvedValue(
                    titles({ live: 40, series: 9 })
                );
                databaseService.getXtreamImportStatus.mockImplementation(
                    (_id: string, type: string) =>
                        Promise.resolve(
                            type === 'movie' ? 'failed' : 'completed'
                        )
                );
                // What the failed import of Films had saved.
                databaseService.hasXtreamCategories.mockImplementation(
                    (_id: string, type: string) =>
                        Promise.resolve(type !== 'series')
                );
                dailyRefresh.updateAccount.mockResolvedValueOnce(
                    updatedInPlace()
                );

                await service.refresh(item, reporter);

                expect(dialogService.openConfirmDialog).not.toHaveBeenCalled();
                // Séries in place, then Films alone emptied and imported:
                // neither Séries nor the unticked Direct.
                expect(dailyRefresh.updateAccount.mock.calls).toEqual([[item]]);
                expect(emptiedTypes()).toEqual([['movie']]);
                expect(router.navigate).toHaveBeenCalledWith([
                    '/workspace',
                    'xtreams',
                    item._id,
                    'vod',
                ]);
            });

            it('starts nothing again for a type importing now, whose import holds the account, and never says « à jour » over it', async () => {
                const { reporter } = createReporter();
                const item = createPlaylistMeta({
                    xtreamContentTypes: ['live', 'movie'],
                });
                directLeft('importing');
                const activity = TestBed.inject(SourceActivityService);
                // Its page opened while the finished catalogs were updated.
                dailyRefresh.updateAccount.mockImplementationOnce(async () => {
                    activity.begin([item._id]);
                    return updatedInPlace();
                });

                await service.refresh(item, reporter);
                // Held from the click on: nothing at all.
                await service.refresh(item, reporter);

                expect(dailyRefresh.updateAccount).toHaveBeenCalledTimes(1);
                expect(dialogService.openConfirmDialog).not.toHaveBeenCalled();
                expect(emptiedTypes()).toEqual([]);
                expect(
                    databaseService.updateXtreamPlaylistDetails
                ).not.toHaveBeenCalled();
                expect(router.navigate).not.toHaveBeenCalled();
                expect(
                    snackBar.open.mock.calls.map(([message]) => message)
                ).toEqual([dialogKey('UPDATING')]);
            });

            it.each<{
                name: string;
                answer: () => Promise<unknown>;
                message: string;
            }>([
                {
                    name: 'a failed update',
                    answer: () => Promise.reject(new Error('offline')),
                    message: 'ERROR',
                },
                {
                    name: 'a list not read',
                    answer: () =>
                        Promise.resolve({
                            status: 'done',
                            outcome: { types: [] },
                            shrunk: [],
                            changed: false,
                        }),
                    message: 'NOT_READ',
                },
                {
                    name: 'a refused short list',
                    answer: () =>
                        Promise.resolve({
                            status: 'done',
                            outcome: { types: [] },
                            shrunk: ['movie'],
                            changed: true,
                        }),
                    message: 'SHRUNK',
                },
            ])(
                'still imports the type after $name, without covering its message',
                async ({ answer, message }) => {
                    jest.spyOn(console, 'error').mockImplementation(
                        () => undefined
                    );
                    snackBar.open.mockReturnValue({
                        onAction: () => new Subject<void>(),
                    });
                    const { reporter } = createReporter();
                    const item = createPlaylistMeta({
                        xtreamContentTypes: ['live', 'movie'],
                    });
                    directLeft('failed');
                    dailyRefresh.updateAccount.mockImplementationOnce(answer);

                    await service.refresh(item, reporter);

                    expect(
                        dialogService.openConfirmDialog
                    ).not.toHaveBeenCalled();
                    expect(router.navigate).toHaveBeenCalledWith([
                        '/workspace',
                        'xtreams',
                        item._id,
                        'live',
                    ]);
                    expect(
                        snackBar.open.mock.calls.map(([text]) => text)
                    ).toEqual([dialogKey('UPDATING'), dialogKey(message)]);
                }
            );

            it('asks first for a restore waiting or an older main process, imports nothing for a busy or non-Xtream source, and imports alone when nothing is finished', async () => {
                const { reporter } = createReporter();
                const item = createPlaylistMeta({
                    xtreamContentTypes: ['live', 'movie'],
                });
                directLeft('failed');
                for (const answer of [
                    { status: 'skipped', reason: 'restore' },
                    { status: 'unsupported' },
                    { status: 'skipped', reason: 'busy' },
                    { status: 'skipped', reason: 'not-xtream' },
                ]) {
                    dailyRefresh.updateAccount.mockResolvedValueOnce(answer);
                    await service.refresh(item, reporter);
                    await confirmPromise;
                    confirmPromise = undefined;
                    // Each answer on its own: no state parked by the last.
                    localStorage.clear();
                }
                expect(dialogService.openConfirmDialog).toHaveBeenCalledTimes(
                    2
                );
                // The two confirmed re-imports emptied every ticked type.
                expect(emptiedTypes()).toEqual([
                    ['live', 'movie'],
                    ['live', 'movie'],
                ]);
                expect(router.navigate).toHaveBeenCalledTimes(2);

                // Nothing finished: Films failed too, with rows left behind;
                // Direct never saved any. Imported on their own, unasked.
                databaseService.getXtreamImportStatus.mockResolvedValue(
                    'failed'
                );
                databaseService.hasXtreamContent.mockImplementation(
                    (_id: string, type: string) =>
                        Promise.resolve(type === 'movie')
                );
                dailyRefresh.updateAccount.mockResolvedValueOnce({
                    status: 'skipped',
                    reason: 'not-imported',
                });
                await service.refresh(item, reporter);

                expect(dialogService.openConfirmDialog).toHaveBeenCalledTimes(
                    2
                );
                expect(emptiedTypes().at(-1)).toEqual(['movie']);
                expect(router.navigate).toHaveBeenCalledTimes(3);
                expect(router.navigate.mock.calls.at(-1)?.[0]).toEqual([
                    '/workspace',
                    'xtreams',
                    item._id,
                    'vod',
                ]);
            });

            it('stays on the section it was refreshed from while the type imports', async () => {
                const { reporter } = createReporter();
                const item = createPlaylistMeta({
                    xtreamContentTypes: ['live', 'series'],
                });
                router.url = `/workspace/xtreams/${item._id}/series`;
                directLeft('cancelled');
                dailyRefresh.updateAccount.mockResolvedValueOnce(
                    updatedInPlace()
                );

                await service.refresh(item, reporter);

                expect(router.navigate).toHaveBeenCalledWith([
                    '/workspace',
                    'xtreams',
                    item._id,
                    'series',
                ]);
                expect(dialogService.openConfirmDialog).not.toHaveBeenCalled();
            });
        });

        it('a refused short list offers « Appliquer quand même »: nothing applies without the click, which updates again with those catalogs accepted (C221 c)', async () => {
            const { reporter, calls } = createReporter();
            const item = createPlaylistMeta();
            const clicks = new Subject<void>();
            snackBar.open.mockReturnValue({ onAction: () => clicks });
            const shrunkFilms = {
                status: 'done',
                outcome: { types: [] },
                shrunk: ['movie'],
                changed: true,
            };
            dailyRefresh.updateAccount
                .mockResolvedValueOnce(shrunkFilms)
                .mockResolvedValueOnce({
                    status: 'done',
                    outcome: { types: [] },
                    updateDate: 7,
                    shrunk: [],
                    changed: true,
                })
                .mockResolvedValueOnce(shrunkFilms);

            await service.refresh(item, reporter);

            // The normal « Rafraîchir » asks nothing more than before.
            expect(dailyRefresh.updateAccount.mock.calls).toEqual([[item]]);
            expect(snackBar.open.mock.calls.at(-1)).toEqual([
                'HOME.PLAYLISTS.REFRESH_XTREAM_DIALOG.SHRUNK',
                'HOME.PLAYLISTS.REFRESH_XTREAM_DIALOG.APPLY_ANYWAY',
                { duration: 15_000 },
            ]);
            expect(calls).toEqual(['begin', 'end']);

            // His click: once more, the refused catalogs only accepted.
            clicks.next();
            await new Promise((resolve) => setTimeout(resolve, 0));
            expect(dailyRefresh.updateAccount.mock.calls[1]).toEqual([
                item,
                { acceptShrunk: ['movie'] },
            ]);
            expect(snackBar.open.mock.calls.at(-1)?.[0]).toBe(
                'HOME.PLAYLISTS.REFRESH_XTREAM_DIALOG.UPDATED'
            );
            expect(calls).toEqual(['begin', 'end', 'begin', 'end']);

            // A next « Rafraîchir » is prudent again, and offers the button again.
            await service.refresh(item, reporter);
            expect(dailyRefresh.updateAccount.mock.calls[2]).toEqual([item]);
            expect(snackBar.open.mock.calls.at(-1)?.[1]).toBe(
                'HOME.PLAYLISTS.REFRESH_XTREAM_DIALOG.APPLY_ANYWAY'
            );
            expect(dialogService.openConfirmDialog).not.toHaveBeenCalled();
            expect(
                databaseService.deleteXtreamPlaylistContent
            ).not.toHaveBeenCalled();
        });

        it('runs once at a time, the launch update included', async () => {
            const { reporter, calls } = createReporter();
            dailyRefresh.isUpdating.mockReturnValue(true);

            await service.refresh(createPlaylistMeta(), reporter);

            expect(service.isUpdating('playlist-1')).toBe(true);
            expect(dailyRefresh.updateAccount).not.toHaveBeenCalled();
            expect(calls).toEqual([]);
        });
    });
});
