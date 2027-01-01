import {
    EnvironmentInjector,
    Injector,
    Signal,
    WritableSignal,
    createEnvironmentInjector,
    runInInjectionContext,
    signal,
} from '@angular/core';
import type {
    DownloadMetadataSnapshot,
    ElectronBridgeDownloadStartPayload,
    ElectronBridgeDownloadStartResult,
} from '@iptvnator/shared/interfaces';
import { TranslateService } from '@ngx-translate/core';
import { DownloadListLoadState } from './download-list-load-state';
import { DownloadPlaceService } from './download-place.service';
import { DownloadThroughputTracker } from './download-throughput-tracker';
import { DownloadItem, DownloadsService } from './downloads.service';
import { LazySnackBar } from './lazy-snack-bar/lazy-snack-bar';
import { RuntimeCapabilitiesService } from './runtime-capabilities.service';

type TestDownloadsService = {
    downloads: WritableSignal<DownloadItem[]>;
    firstList: DownloadsService['firstList'];
    isPaused: DownloadsService['isPaused'];
    downloadFolder: WritableSignal<string>;
    isAvailable: () => boolean;
    isLoadingDownloads: Signal<boolean>;
    hasAuthoritativeDownloadList: Signal<boolean>;
    hasLoadedDownloads: Signal<boolean>;
    loadDownloads: DownloadsService['loadDownloads'];
    loadDownloadFolder: DownloadsService['loadDownloadFolder'];
    pauseDownload: DownloadsService['pauseDownload'];
    redownloadMissing: DownloadsService['redownloadMissing'];
    resumeDownload: DownloadsService['resumeDownload'];
    selectFolder: DownloadsService['selectFolder'];
    startDownload: DownloadsService['startDownload'];
    updateMetadata: DownloadsService['updateMetadata'];
    downloadListLoadState: DownloadListLoadState;
    throughput: DownloadThroughputTracker;
    waits: { follow: jest.Mock; stop: jest.Mock };
};

type DownloadsElectronStub = {
    downloadsGetDefaultFolder?: jest.Mock<Promise<string>, []>;
    downloadsStart?: jest.Mock<
        Promise<ElectronBridgeDownloadStartResult>,
        [ElectronBridgeDownloadStartPayload]
    >;
    downloadsUpdateMetadata?: jest.Mock<
        Promise<{ success: boolean; error?: string }>,
        [number, DownloadMetadataSnapshot]
    >;
    downloadsOpenFileHere?: jest.Mock<
        Promise<{ success: boolean; url?: string }>,
        [string]
    >;
    downloadsPause?: jest.Mock<Promise<{ success: boolean }>, [number]>;
    downloadsRedownloadMissing?: jest.Mock<
        Promise<{ success: boolean; recovered?: boolean }>,
        [number]
    >;
    downloadsResume?: jest.Mock<
        Promise<{ success: boolean }>,
        [number, string]
    >;
    downloadsRetry?: jest.Mock<Promise<{ success: boolean }>, [number, string]>;
    downloadsSelectFolder?: jest.Mock<
        Promise<string | null>,
        [defaultPath?: string]
    >;
    downloadsGetList: jest.Mock<Promise<DownloadItem[]>, []>;
    downloadsDiskSpace?: jest.Mock<
        Promise<{ freeBytes: number | null; ready: number[] }>,
        []
    >;
    onDownloadsUpdate?: (callback: () => void) => () => void;
};

const metadataSnapshot: DownloadMetadataSnapshot = {
    version: 1,
    language: 'en',
    mediaKind: 'movie',
    title: 'Offline Movie',
    plot: 'Stored for offline details.',
};

describe('DownloadsService', () => {
    const testWindow = window as unknown as {
        electron?: DownloadsElectronStub;
    };
    const originalElectron = testWindow.electron;

    afterEach(() => {
        testWindow.electron = originalElectron;
        jest.restoreAllMocks();
    });

    function createDownload(
        id: number,
        playlistId = 'playlist-1'
    ): DownloadItem {
        return {
            id,
            playlistId,
            xtreamId: id,
            contentType: 'vod',
            title: `Movie ${id}`,
            url: `https://example.com/${id}.mp4`,
            status: 'completed',
        };
    }

    function createDeferred<T>() {
        let resolve!: (value: T) => void;
        let reject!: (reason?: unknown) => void;
        const promise = new Promise<T>((promiseResolve, promiseReject) => {
            resolve = promiseResolve;
            reject = promiseReject;
        });

        return { promise, resolve, reject };
    }

    function createMetadataUpdateMock(result: {
        success: boolean;
        error?: string;
    }) {
        return jest
            .fn<
                Promise<{ success: boolean; error?: string }>,
                [number, DownloadMetadataSnapshot]
            >()
            .mockResolvedValue(result);
    }

    function createService(initialDownloads: DownloadItem[] = []) {
        const downloads = signal(initialDownloads);
        const downloadListLoadState = new DownloadListLoadState();
        const downloadFolder = signal('');
        const service = Object.create(
            DownloadsService.prototype
        ) as TestDownloadsService;

        Object.assign(service, {
            downloads,
            settledDownloads: downloads,
            downloadFolder,
            resumingIds: signal<readonly number[]>([]),
            firstList: null,
            isAvailable: () => true,
            downloadListLoadState,
            isLoadingDownloads: downloadListLoadState.isLoading,
            hasAuthoritativeDownloadList:
                downloadListLoadState.hasAuthoritativeList,
            hasLoadedDownloads: downloadListLoadState.hasLoaded,
            waits: { follow: jest.fn(), stop: jest.fn() },
            throughput: new DownloadThroughputTracker(
                { now: () => 0, every: () => () => undefined },
                { load: () => 0, save: () => undefined }
            ),
        });

        return service;
    }

    it('feeds the throughput meter with each loaded list', async () => {
        const running: DownloadItem = {
            ...createDownload(7),
            status: 'downloading',
            bytesDownloaded: 1_000,
        };
        testWindow.electron = {
            downloadsGetList: jest.fn(async () => [running]),
        };
        const service = createService();
        const observe = jest.spyOn(service.throughput, 'observe');

        await service.loadDownloads();

        expect(observe).toHaveBeenCalledWith([running]);
        expect(service.throughput.snapshot().activeCount).toBe(1);
    });

    it('stops the throughput clock when destroyed', () => {
        testWindow.electron = { downloadsGetList: jest.fn() };
        const service = createService();
        const stop = jest.spyOn(service.throughput, 'stop');

        (service as unknown as DownloadsService).ngOnDestroy();

        expect(stop).toHaveBeenCalledTimes(1);
    });

    it('exposes a download metadata snapshot on list items', () => {
        const item: DownloadItem = {
            ...createDownload(42),
            metadataSnapshot,
        };

        expect(item.metadataSnapshot).toBe(metadataSnapshot);
    });

    /** The service the app builds, where it cannot download. */
    function withRealService(check: (service: DownloadsService) => void) {
        const injector = createEnvironmentInjector(
            [
                DownloadsService,
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: { supportsDownloads: false },
                },
            ],
            Injector.NULL as unknown as EnvironmentInjector
        );

        try {
            check(
                runInInjectionContext(injector, () => new DownloadsService())
            );
        } finally {
            injector.destroy();
        }
    }

    it('reports availability through the runtime capability', () => {
        withRealService((service) => expect(service.isAvailable()).toBe(false));
    });

    // The main process tells of a running download twice a second: a page
    // that shows no progress must not be worked out again each time.
    it('leaves the settled list as it is while a download advances, and tells all the rest', () => {
        const done: DownloadItem = {
            ...createDownload(1),
            filePath: 'C:/films/1.mp4',
            keptImages: { 'https://example.com/1.jpg': 'file:///1.jpg' },
            metadataSnapshot,
        };
        const running: DownloadItem = {
            ...createDownload(2),
            status: 'downloading',
            bytesDownloaded: 0,
        };
        const told: DownloadItem[][] = [
            [done, { ...running, status: 'paused' }],
            [done, { ...running, status: 'completed', filePath: 'C:/2.mp4' }],
            [{ ...done, fileAvailability: 'missing' }, running],
            [{ ...done, keptImages: {} }, running],
            // Its page read again: TMDB's number, then the film's year.
            ...[{ tmdbId: 7 }, { year: 1980 }].map((read) => [
                {
                    ...done,
                    metadataSnapshot: { ...metadataSnapshot, ...read },
                },
                running,
            ]),
            [done, running, createDownload(3)],
            [running],
        ];
        withRealService((service) => {
            // Each list read from the main process brings new objects.
            const read = (rows: DownloadItem[]) => {
                service.downloads.set(JSON.parse(JSON.stringify(rows)));
                return service.settledDownloads();
            };
            const settled = read([done, running]);
            for (const bytesDownloaded of [1_000, 2_000, 9_000]) {
                const advanced = {
                    ...running,
                    bytesDownloaded,
                    totalBytes: 9_000,
                    updatedAt: `2026-12-23 13:00:0${bytesDownloaded / 1_000}`,
                };
                expect(read([done, advanced])).toBe(settled);
                expect(service.downloads()).toEqual([done, advanced]);
            }
            for (const rows of told) {
                read([done, running]);
                expect(read(rows)).toEqual(rows);
            }
        });
    });

    it('loads the global download list without a playlist filter and tracks request state', async () => {
        const item = createDownload(1);
        const pending = createDeferred<DownloadItem[]>();
        const electron = {
            downloadsGetList: jest.fn(() => pending.promise),
        };
        testWindow.electron = electron;
        const service = createService();

        const request = service.loadDownloads();

        expect(service.isLoadingDownloads()).toBe(true);
        expect(service.hasAuthoritativeDownloadList()).toBe(false);
        expect(service.hasLoadedDownloads()).toBe(false);
        expect(service.firstList).toBeNull();
        expect(electron.downloadsGetList).toHaveBeenCalledWith();

        pending.resolve([item]);
        await request;

        expect(service.downloads()).toEqual([item]);
        expect(service.isLoadingDownloads()).toBe(false);
        expect(service.hasAuthoritativeDownloadList()).toBe(true);
        expect(service.hasLoadedDownloads()).toBe(true);

        electron.downloadsGetList.mockResolvedValue([]);
        await service.loadDownloads();
        expect(service.downloads()).toEqual([]);
        expect(service.firstList).toEqual([item]);
    });

    it('uses the main-process authorized download folder instead of renderer storage', async () => {
        const electron = {
            downloadsGetDefaultFolder: jest.fn(async () => '/authorized'),
            downloadsGetList: jest.fn(async () => []),
        };
        testWindow.electron = electron;
        const service = createService();

        await expect(service.loadDownloadFolder()).resolves.toBe('/authorized');
        expect(service.downloadFolder()).toBe('/authorized');
        expect(electron.downloadsGetDefaultFolder).toHaveBeenCalledTimes(1);
    });

    it('forwards a metadata snapshot unchanged when starting a download', async () => {
        const electron = {
            downloadsGetDefaultFolder: jest.fn(async () => '/downloads'),
            downloadsGetList: jest.fn(async () => []),
            downloadsStart: jest
                .fn<
                    Promise<{ id: number; success: boolean }>,
                    [ElectronBridgeDownloadStartPayload]
                >()
                .mockResolvedValue({ id: 42, success: true }),
        };
        testWindow.electron = electron;
        const service = createService();

        await expect(
            service.startDownload({
                playlistId: 'playlist-1',
                xtreamId: 7,
                contentType: 'vod',
                title: 'Offline Movie',
                url: 'https://example.com/movie.mp4',
                metadataSnapshot,
            })
        ).resolves.toEqual({ id: 42, success: true });

        expect(electron.downloadsStart).toHaveBeenCalledWith({
            playlistId: 'playlist-1',
            xtreamId: 7,
            contentType: 'vod',
            title: 'Offline Movie',
            url: 'https://example.com/movie.mp4',
            metadataSnapshot,
            downloadFolder: '/downloads',
        });
        expect(electron.downloadsStart.mock.calls[0][0].metadataSnapshot).toBe(
            metadataSnapshot
        );

        // In the phone app (6.3): its card needs his word, asked for with a
        // film that starts, never with one that does not.
        const app = globalThis as { AuroraPhone?: unknown };
        const tell = jest.fn();
        const downloadsStart = jest
            .fn()
            .mockResolvedValueOnce({
                success: false,
                reason: 'already-in-progress',
            })
            .mockResolvedValue({ id: 1, success: true });
        testWindow.electron = undefined;
        app.AuroraPhone = { tell, downloads: { ...electron, downloadsStart } };
        try {
            const film = {
                playlistId: 'playlist-1',
                xtreamId: 8,
                contentType: 'vod' as const,
                title: 'Dune',
                url: 'https://example.com/8.mkv',
            };
            await service.startDownload(film);
            expect(tell).not.toHaveBeenCalled();
            await service.startDownload(film);
            expect(tell.mock.calls).toEqual([['askNotices']]);
        } finally {
            delete app.AuroraPhone;
        }
    });

    it('returns an already-in-progress start result unchanged', async () => {
        const bridgeResult: ElectronBridgeDownloadStartResult = {
            success: false,
            reason: 'already-in-progress',
        };
        const electron = {
            downloadsGetDefaultFolder: jest.fn(async () => '/downloads'),
            downloadsGetList: jest.fn(async () => []),
            downloadsStart: jest
                .fn<
                    Promise<ElectronBridgeDownloadStartResult>,
                    [ElectronBridgeDownloadStartPayload]
                >()
                .mockResolvedValue(bridgeResult),
        };
        testWindow.electron = electron;
        const service = createService();

        await expect(
            service.startDownload({
                playlistId: 'playlist-1',
                xtreamId: 7,
                contentType: 'episode',
                seriesXtreamId: 3,
                seasonNumber: 1,
                episodeNumber: 2,
                title: 'Episode 2',
                url: 'https://example.com/episode-2.mp4',
            })
        ).resolves.toBe(bridgeResult);
    });

    it('stores a selected download folder returned by the main process', async () => {
        const electron = {
            downloadsSelectFolder: jest.fn(async () => '/selected'),
            downloadsGetList: jest.fn(async () => []),
        };
        testWindow.electron = electron;
        const service = createService();

        const selected = service.selectFolder();
        // 5-AUTRES-ECRANS-F1: nothing is waited for before the dialog opens.
        expect(electron.downloadsSelectFolder).toHaveBeenCalledTimes(1);
        await expect(selected).resolves.toBe('/selected');
        expect(service.downloadFolder()).toBe('/selected');
        expect(electron.downloadsSelectFolder).toHaveBeenCalledTimes(1);
    });

    // 3R-SAUVEGARDE-DOSSIER-CHOISIR: the service forwards the folder the dialog
    // should open on (the main opens it only when it exists on this PC) and keeps
    // the folder the dialog returns.
    it('passes the folder the native dialog opens on', async () => {
        const electron = {
            downloadsSelectFolder: jest.fn<
                Promise<string | null>,
                [defaultPath?: string]
            >(async () => 'C:\\Films'),
            downloadsGetList: jest.fn(async () => []),
        };
        testWindow.electron = electron;
        const service = createService();

        await expect(service.selectFolder('C:\\Films')).resolves.toBe(
            'C:\\Films'
        );
        expect(electron.downloadsSelectFolder).toHaveBeenCalledWith(
            'C:\\Films'
        );
        expect(service.downloadFolder()).toBe('C:\\Films');
    });

    it('stores the folder picked in the dialog, not the one it opened on', async () => {
        const electron = {
            downloadsSelectFolder: jest.fn<
                Promise<string | null>,
                [defaultPath?: string]
            >(async () => 'D:\\Autre'),
            downloadsGetList: jest.fn(async () => []),
        };
        testWindow.electron = electron;
        const service = createService();

        await expect(service.selectFolder('C:\\Films')).resolves.toBe(
            'D:\\Autre'
        );
        expect(electron.downloadsSelectFolder).toHaveBeenCalledTimes(1);
        expect(electron.downloadsSelectFolder).toHaveBeenCalledWith(
            'C:\\Films'
        );
        expect(service.downloadFolder()).toBe('D:\\Autre');
    });

    it('keeps the current folder when the dialog opened on a backup folder is cancelled', async () => {
        const electron = {
            downloadsSelectFolder: jest.fn<
                Promise<string | null>,
                [defaultPath?: string]
            >(async () => null),
            downloadsGetList: jest.fn(async () => []),
        };
        testWindow.electron = electron;
        const consoleError = jest
            .spyOn(console, 'error')
            .mockImplementation(() => undefined);
        const service = createService();
        service.downloadFolder.set('E:\\Avant');

        await expect(service.selectFolder('C:\\Films')).resolves.toBeNull();
        expect(electron.downloadsSelectFolder).toHaveBeenCalledTimes(1);
        expect(electron.downloadsSelectFolder).toHaveBeenCalledWith(
            'C:\\Films'
        );
        expect(service.downloadFolder()).toBe('E:\\Avant');
        // A cancelled dialog is not an error: nothing is logged.
        expect(consoleError).not.toHaveBeenCalled();
    });

    it('resolves null and keeps the folder when the folder dialog fails', async () => {
        const error = new Error('authorize failed');
        jest.spyOn(console, 'error').mockImplementation(() => undefined);
        const electron = {
            downloadsSelectFolder: jest.fn<
                Promise<string | null>,
                [defaultPath?: string]
            >(async () => {
                throw error;
            }),
            downloadsGetList: jest.fn(async () => []),
        };
        testWindow.electron = electron;
        const service = createService();
        service.downloadFolder.set('E:\\Avant');

        await expect(service.selectFolder('C:\\Films')).resolves.toBeNull();
        expect(electron.downloadsSelectFolder).toHaveBeenCalledTimes(1);
        expect(electron.downloadsSelectFolder).toHaveBeenCalledWith(
            'C:\\Films'
        );
        expect(service.downloadFolder()).toBe('E:\\Avant');
        expect(console.error).toHaveBeenCalledWith(
            '[DownloadsService] Error selecting folder:',
            error
        );
    });

    it('asks nothing of the bridge without downloads (the web version)', async () => {
        const electron = {
            downloadsSelectFolder: jest.fn<
                Promise<string | null>,
                [defaultPath?: string]
            >(async () => 'D:\\Autre'),
            downloadsGetList: jest.fn(async () => []),
        };
        testWindow.electron = electron;
        const service = createService();
        service.isAvailable = () => false;

        await expect(service.selectFolder('C:\\Films')).resolves.toBeNull();
        expect(electron.downloadsSelectFolder).not.toHaveBeenCalled();
    });

    it('passes no folder when called without one (the Downloads screen)', async () => {
        const electron = {
            downloadsSelectFolder: jest.fn<
                Promise<string | null>,
                [defaultPath?: string]
            >(async () => '/selected'),
            downloadsGetList: jest.fn(async () => []),
        };
        testWindow.electron = electron;
        const service = createService();
        service.downloadFolder.set('E:\\Avant');

        await expect(service.selectFolder()).resolves.toBe('/selected');
        expect(electron.downloadsSelectFolder).toHaveBeenCalledTimes(1);
        expect(electron.downloadsSelectFolder.mock.calls[0][0]).toBeUndefined();
    });

    it('opens for the app’s own player only the formats it reads (idea 130)', async () => {
        const opened = {
            success: true,
            url: 'http://127.0.0.1:50000/film/t/film.mkv',
        };
        const open = jest.fn(async (_filePath: string) => opened);
        testWindow.electron = {
            downloadsGetList: jest.fn(),
            downloadsOpenFileHere: open,
        };
        const service = createService() as unknown as DownloadsService;
        const left = { success: false, error: 'Not played here' };

        await expect(
            service.openDownloadHere('C:/Films/7.MKV')
        ).resolves.toEqual(opened);
        await expect(
            service.openDownloadHere('C:/Films/7.avi')
        ).resolves.toEqual(left);
        expect(open.mock.calls).toEqual([['C:/Films/7.MKV']]);

        // An older preload.
        testWindow.electron = { downloadsGetList: jest.fn() };
        await expect(
            service.openDownloadHere('C:/Films/7.MKV')
        ).resolves.toEqual(left);
    });

    it('forwards pause requests to the main process', async () => {
        const electron = {
            downloadsGetList: jest.fn(async () => []),
            downloadsPause: jest.fn(async (downloadId: number) => ({
                success: downloadId === 42,
            })),
        };
        testWindow.electron = electron;
        const service = createService();

        await expect(service.pauseDownload(42)).resolves.toEqual({
            success: true,
        });
        expect(electron.downloadsPause).toHaveBeenCalledWith(42);

        // In the phone app, its own queue (6.3).
        const app = globalThis as { AuroraPhone?: unknown };
        const downloads = {
            downloadsGetList: jest.fn(async () => [createDownload(3)]),
            downloadsPause: jest.fn(async (_id: number) => ({ success: true })),
        };
        testWindow.electron = undefined;
        app.AuroraPhone = { tell: jest.fn(), downloads };
        try {
            await expect(service.pauseDownload(3)).resolves.toEqual({
                success: true,
            });
            expect(downloads.downloadsPause).toHaveBeenCalledWith(3);
            await service.loadDownloads();
            expect(service.downloads().map(({ id }) => id)).toEqual([3]);
        } finally {
            delete app.AuroraPhone;
        }
    });

    it('shows a download resumed from the click, paused again when refused, its true status kept', async () => {
        const paused: DownloadItem = {
            ...createDownload(42),
            status: 'paused',
        };
        let rows = [paused];
        let answer = createDeferred<{ success: boolean }>();
        const electron = {
            downloadsGetDefaultFolder: jest.fn(async () => '/downloads'),
            downloadsGetList: jest.fn(async () => rows),
            downloadsResume: jest.fn<
                Promise<{ success: boolean }>,
                [number, string]
            >(() => answer.promise),
        };
        testWindow.electron = electron;
        const service = createService(rows);
        const isPaused = () => service.isPaused(42, 'playlist-1', 'vod');

        const refused = service.resumeDownload(42);
        expect(isPaused()).toBe(false);
        answer.resolve({ success: false });
        await expect(refused).resolves.toEqual({ success: false });
        expect(isPaused()).toBe(true);

        answer = createDeferred<{ success: boolean }>();
        const resuming = service.resumeDownload(42);
        // Another download's progress reads the list meanwhile.
        await service.loadDownloads();
        expect(isPaused()).toBe(false);
        // What the guard of an account's places reads: it runs nowhere yet.
        expect(service.downloads()[0].status).toBe('paused');
        answer.resolve({ success: true });
        await expect(resuming).resolves.toEqual({ success: true });
        expect(electron.downloadsResume).toHaveBeenCalledWith(42, '/downloads');
        // Nor is it paused again before the list is read.
        expect(isPaused()).toBe(false);

        rows = [{ ...paused, status: 'downloading' }];
        await service.loadDownloads();
        rows = [paused];
        await service.loadDownloads();
        // Paused by hand since: « Reprendre » is there again.
        expect(isPaused()).toBe(true);
    });

    // Idea 132: the engine pauses what the disk has no room for; the page
    // resumes it, since it knows whether a film is playing.
    describe('downloads that start again on their own', () => {
        const waiting = (id: number): DownloadItem => ({
            ...createDownload(id),
            status: 'paused',
            errorMessage: `DOWNLOAD_WAITS_FOR_SPACE (${1.5 * 1024 ** 3}): Free`,
        });
        /** Long enough for whatever must not happen to have happened. */
        const settled = () =>
            new Promise<void>((resolve) => setTimeout(resolve, 20));
        const until = async (done: () => boolean) => {
            for (let i = 0; i < 400 && !done(); i++) await settled();
            expect(done()).toBe(true);
        };
        let injector: EnvironmentInjector;
        afterEach(() => injector.destroy());

        async function open(first: DownloadItem[]) {
            let rows = first;
            const looks: (() => void)[] = [];
            jest.spyOn(globalThis, 'setInterval').mockImplementation(((
                look: () => void,
                ms: number
            ) => {
                if (ms === 20_000) looks.push(look);
                return 0;
            }) as never);
            const space = jest.fn(async () => ({
                freeBytes: 5,
                ready: [1, 2],
            }));
            const resume = jest.fn(async (_id: number, _folder: string) => ({
                success: true,
            }));
            const retry = jest.fn(async (_id: number, _folder: string) => ({
                success: true,
            }));
            testWindow.electron = {
                downloadsRetry: retry,
                downloadsDiskSpace: space,
                downloadsGetDefaultFolder: jest.fn(async () => '/downloads'),
                downloadsGetList: jest.fn(async () => rows),
                downloadsResume: resume,
                onDownloadsUpdate: () => () => undefined,
            };
            const notice = jest.fn();
            injector = createEnvironmentInjector(
                [
                    DownloadsService,
                    DownloadPlaceService,
                    { provide: LazySnackBar, useValue: { open: notice } },
                    {
                        provide: RuntimeCapabilitiesService,
                        useValue: { supportsDownloads: true },
                    },
                    {
                        provide: TranslateService,
                        useValue: {
                            currentLang: 'fr',
                            instant: (key: string, words?: object) =>
                                words ? `${key} ${JSON.stringify(words)}` : key,
                        },
                    },
                ],
                Injector.NULL as unknown as EnvironmentInjector
            );
            const service = injector.get(DownloadsService);
            const show = async (next: DownloadItem[]) => {
                rows = next;
                await service.loadDownloads();
                await settled();
            };
            await until(() => service.hasLoadedDownloads());
            return {
                looks,
                notice,
                place: injector.get(DownloadPlaceService),
                resume,
                retry,
                show,
                space,
                times: () => [...service.retryTimes()],
            };
        }

        it('resumes them once their disk has room, never while a film plays', async () => {
            const t = await open([waiting(1), createDownload(2)]);
            // Read every 20 s, for as long as one waits.
            await until(() => t.looks.length === 1);
            t.place.taken.set(true);
            t.looks[0]();
            await settled();
            expect(t.space).not.toHaveBeenCalled();

            t.place.taken.set(false);
            t.looks[0]();
            await until(() => t.resume.mock.calls.length > 0);
            await settled();
            // The second one is finished: its place in the answer is old.
            expect(t.resume.mock.calls).toEqual([[1, '/downloads']]);

            // The film started while the disk was being read.
            t.space.mockImplementationOnce(async () => {
                t.place.taken.set(true);
                return { freeBytes: 5, ready: [1] };
            });
            window.dispatchEvent(new Event('focus'));
            await settled();
            expect(t.space).toHaveBeenCalledTimes(2);
            expect(t.resume).toHaveBeenCalledTimes(1);

            // None waits any more: nothing is read.
            t.place.taken.set(false);
            await t.show([createDownload(1)]);
            window.dispatchEvent(new Event('focus'));
            await settled();
            expect(t.space).toHaveBeenCalledTimes(2);
        });

        it('says it once when a film starts waiting, not at the next opening', async () => {
            const t = await open([waiting(1)]);
            await until(() => t.looks.length === 1);
            expect(t.notice).not.toHaveBeenCalled();

            await t.show([waiting(1), waiting(2)]);
            expect(t.notice).toHaveBeenCalledTimes(1);
            expect(t.notice.mock.calls[0][0]).toBe(
                'DOWNLOADS.SPACE.NOTICE {"title":"Movie 2","size":"1,5\u00a0DOWNLOADS.THROUGHPUT.UNIT.GB"}'
            );
            // The rest of a season: the list says it for each.
            await t.show([waiting(1), waiting(2), waiting(3)]);
            expect(t.notice).toHaveBeenCalledTimes(1);
        });

        // Idea 136.
        describe('after a failure that may pass', () => {
            const MINUTE = 60_000;
            let now: number;
            let online: jest.SpyInstance;
            const failed = (
                id: number,
                changes: Partial<DownloadItem> = {}
            ): DownloadItem => ({
                ...createDownload(id),
                bytesDownloaded: 1_000_000,
                status: 'failed',
                errorMessage:
                    'DOWNLOAD_NETWORK_INTERRUPTED (ECONNRESET): Retry to continue from the saved partial file',
                updatedAt: 'first',
                ...changes,
            });
            const running = (id: number): DownloadItem => ({
                ...createDownload(id),
                status: 'downloading',
            });
            beforeEach(() => {
                now = 1_800_000_000_000;
                jest.spyOn(Date, 'now').mockImplementation(() => now);
                online = jest.spyOn(navigator, 'onLine', 'get');
                online.mockReturnValue(true);
            });
            /** Film 2 has just failed; its first try is a minute away. */
            async function openWithOneFailed() {
                const t = await open([running(2)]);
                await t.show([failed(2)]);
                await until(() => t.looks.length === 1);
                return { ...t, look: t.looks[0] };
            }

            it('tries again later and later, four times, then leaves it to a click', async () => {
                const t = await openWithOneFailed();
                for (const [index, minutes] of [1, 5, 30, 120].entries()) {
                    expect(t.times()).toEqual([[2, now + minutes * MINUTE]]);
                    now += minutes * MINUTE - 1;
                    t.look();
                    await settled();
                    expect(t.retry).toHaveBeenCalledTimes(index);
                    now += 1;
                    t.look();
                    await until(() => t.retry.mock.calls.length === index + 1);
                    expect(t.times()).toEqual([]);
                    // It failed again before a list was read: its date tells.
                    await t.show([failed(2, { updatedAt: `${index}` })]);
                }
                expect(t.retry).toHaveBeenLastCalledWith(2, '/downloads');
                expect(t.times()).toEqual([]);
            });

            it('starts counting again once it has moved on, not on a server that starts over', async () => {
                const t = await openWithOneFailed();
                const failAgainAt = async (bytesDownloaded: number) => {
                    const before = t.retry.mock.calls.length;
                    now = t.times()[0][1];
                    t.look();
                    await until(() => t.retry.mock.calls.length > before);
                    await t.show([running(2)]);
                    await t.show([failed(2, { bytesDownloaded })]);
                    return (t.times()[0][1] - now) / MINUTE;
                };
                expect(await failAgainAt(5_000_000)).toBe(1);
                expect(await failAgainAt(2_000_000)).toBe(5);
                // More than the last time, less than the most it ever had.
                expect(await failAgainAt(4_000_000)).toBe(30);
                expect(await failAgainAt(9_000_000)).toBe(1);
            });

            it('waits for the film to end and for the network, then goes at once', async () => {
                const t = await openWithOneFailed();
                now += MINUTE;
                t.place.taken.set(true);
                t.look();
                await settled();
                expect(t.times()).toEqual([[2, 0]]);

                t.place.taken.set(false);
                online.mockReturnValue(false);
                t.look();
                await settled();
                expect(t.times()).toEqual([[2, 0]]);
                expect(t.retry).not.toHaveBeenCalled();

                online.mockReturnValue(true);
                window.dispatchEvent(new Event('online'));
                await until(() => t.retry.mock.calls.length === 1);

                // The next one is 5 min away: the network back is enough.
                await t.show([failed(2, { updatedAt: 'second' })]);
                // The list is read again before the answer comes.
                t.retry.mockImplementationOnce(async () => {
                    await t.show([failed(2, { updatedAt: 'second' })]);
                    return { success: false };
                });
                window.dispatchEvent(new Event('online'));
                // Not even queued: a try like the others, and still watched.
                await until(() => t.times()[0]?.[1] === now + 30 * MINUTE);
                expect(t.retry).toHaveBeenCalledTimes(2);
                window.dispatchEvent(new Event('online'));
                await until(() => t.retry.mock.calls.length === 3);
            });

            it('leaves to a click what will not pass, an archive, and what failed another day', async () => {
                const t = await open(
                    [1, 3, 4, 5, 6].map(running).concat(failed(2))
                );
                await t.show([
                    failed(1, {
                        errorMessage: 'Request failed with status code 404',
                    }),
                    failed(2),
                    failed(3, { errorMessage: 'DOWNLOAD_NOT_A_FILM: A page' }),
                    failed(4, { contentType: 'catchup' }),
                    failed(5, {
                        errorMessage: 'Request failed with status code 503',
                    }),
                    running(6),
                ]);
                await until(() => t.looks.length === 1);
                expect(t.times()).toEqual([[5, now + MINUTE]]);

                // Tried by hand meanwhile: the app no longer has to.
                await t.show([failed(1), failed(2), running(5)]);
                expect(t.times()).toEqual([]);

                // The phone goes on with what it has of an archive (6.5).
                const app = globalThis as { AuroraPhone?: unknown };
                app.AuroraPhone = {
                    tell: jest.fn(),
                    downloads: testWindow.electron,
                };
                try {
                    await t.show([running(4)]);
                    await t.show([failed(4, { contentType: 'catchup' })]);
                    expect(t.times()).toEqual([[4, now + MINUTE]]);
                } finally {
                    delete app.AuroraPhone;
                }
            });
        });
    });

    it('re-downloads a missing completed file by managed id', async () => {
        const electron = {
            downloadsGetList: jest.fn(async () => []),
            downloadsRedownloadMissing: jest.fn(async (downloadId: number) => ({
                success: downloadId === 42,
            })),
        };
        testWindow.electron = electron;
        const service = createService() as unknown as DownloadsService;

        await expect(service.redownloadMissing(42)).resolves.toEqual({
            success: true,
        });
        expect(electron.downloadsRedownloadMissing).toHaveBeenCalledWith(42);
    });

    it('updates metadata by managed id and reloads the authoritative list on success', async () => {
        const refreshed = {
            ...createDownload(42),
            metadataSnapshot,
        };
        const electron = {
            downloadsGetList: jest.fn(async () => [refreshed]),
            downloadsUpdateMetadata: createMetadataUpdateMock({
                success: true,
            }),
        };
        testWindow.electron = electron;
        const service = createService([createDownload(42)]);

        await expect(
            service.updateMetadata(42, metadataSnapshot)
        ).resolves.toEqual({ success: true });

        expect(electron.downloadsUpdateMetadata).toHaveBeenCalledWith(
            42,
            metadataSnapshot
        );
        expect(electron.downloadsGetList).toHaveBeenCalledTimes(1);
        expect(service.downloads()).toEqual([refreshed]);
    });

    it('returns a metadata update bridge failure without reloading', async () => {
        const electron = {
            downloadsGetList: jest.fn(async () => []),
            downloadsUpdateMetadata: createMetadataUpdateMock({
                error: 'Metadata rejected',
                success: false,
            }),
        };
        testWindow.electron = electron;
        const service = createService();

        await expect(
            service.updateMetadata(42, metadataSnapshot)
        ).resolves.toEqual({
            error: 'Metadata rejected',
            success: false,
        });
        expect(electron.downloadsGetList).not.toHaveBeenCalled();
    });

    it('does not touch the bridge when metadata updates are unavailable', async () => {
        const electron = {
            downloadsGetList: jest.fn(async () => []),
            downloadsUpdateMetadata: createMetadataUpdateMock({
                success: true,
            }),
        };
        testWindow.electron = electron;
        const service = createService();
        service.isAvailable = () => false;

        await expect(
            service.updateMetadata(42, metadataSnapshot)
        ).resolves.toEqual({ success: false });
        expect(electron.downloadsUpdateMetadata).not.toHaveBeenCalled();
        expect(electron.downloadsGetList).not.toHaveBeenCalled();
    });

    it('returns a safe failure when the metadata update bridge throws', async () => {
        const error = new Error('metadata update failed');
        jest.spyOn(console, 'error').mockImplementation(() => undefined);
        const electron = {
            downloadsGetList: jest.fn(async () => []),
            downloadsUpdateMetadata: jest
                .fn<
                    Promise<{ success: boolean; error?: string }>,
                    [number, DownloadMetadataSnapshot]
                >()
                .mockRejectedValue(error),
        };
        testWindow.electron = electron;
        const service = createService();

        await expect(
            service.updateMetadata(42, metadataSnapshot)
        ).resolves.toEqual({
            error: 'metadata update failed',
            success: false,
        });
        expect(electron.downloadsGetList).not.toHaveBeenCalled();
        expect(console.error).toHaveBeenCalledWith(
            '[DownloadsService] Metadata update error:',
            error
        );
    });

    it('stringifies a non-Error metadata update failure', async () => {
        const error = { message: 404 };
        jest.spyOn(console, 'error').mockImplementation(() => undefined);
        const electron = {
            downloadsGetList: jest.fn(async () => []),
            downloadsUpdateMetadata: jest
                .fn<
                    Promise<{ success: boolean; error?: string }>,
                    [number, DownloadMetadataSnapshot]
                >()
                .mockRejectedValue(error),
        };
        testWindow.electron = electron;
        const service = createService();

        await expect(
            service.updateMetadata(42, metadataSnapshot)
        ).resolves.toEqual({
            error: '[object Object]',
            success: false,
        });
        expect(console.error).toHaveBeenCalledWith(
            '[DownloadsService] Metadata update error:',
            error
        );
    });

    it('returns a safe failure when the metadata reload throws', async () => {
        const error = new Error('metadata reload failed');
        jest.spyOn(console, 'error').mockImplementation(() => undefined);
        const electron = {
            downloadsGetList: jest.fn(async () => []),
            downloadsUpdateMetadata: createMetadataUpdateMock({
                success: true,
            }),
        };
        testWindow.electron = electron;
        const service = createService();
        service.loadDownloads = jest.fn().mockRejectedValue(error);

        await expect(
            service.updateMetadata(42, metadataSnapshot)
        ).resolves.toEqual({
            error: 'metadata reload failed',
            success: false,
        });
        expect(console.error).toHaveBeenCalledWith(
            '[DownloadsService] Metadata update error:',
            error
        );
    });

    it('marks a failed request complete while making the preserved list non-authoritative', async () => {
        const existing = createDownload(1);
        const error = new Error('download query failed');
        const pending = createDeferred<DownloadItem[]>();
        jest.spyOn(console, 'error').mockImplementation(() => undefined);
        testWindow.electron = {
            downloadsGetList: jest.fn(() => pending.promise),
        };
        const service = createService([existing]);
        service.downloadListLoadState.markSucceeded();

        const request = service.loadDownloads();

        expect(service.hasAuthoritativeDownloadList()).toBe(true);
        pending.reject(error);
        await request;

        expect(service.downloads()).toEqual([existing]);
        expect(service.isLoadingDownloads()).toBe(false);
        expect(service.hasAuthoritativeDownloadList()).toBe(false);
        expect(service.hasLoadedDownloads()).toBe(true);
        expect(console.error).toHaveBeenCalledWith(
            '[DownloadsService] Error loading downloads:',
            error
        );
    });

    it('serializes overlapping requests and finishes with the trailing snapshot', async () => {
        const initialItem = createDownload(1, 'playlist-initial');
        const latestItem = createDownload(2, 'playlist-new');
        const first = createDeferred<DownloadItem[]>();
        const second = createDeferred<DownloadItem[]>();
        const electron = {
            downloadsGetList: jest
                .fn()
                .mockReturnValueOnce(first.promise)
                .mockReturnValueOnce(second.promise),
        };
        testWindow.electron = electron;
        const service = createService();

        const firstRequest = service.loadDownloads();
        const secondRequest = service.loadDownloads();

        expect(service.isLoadingDownloads()).toBe(true);
        expect(electron.downloadsGetList).toHaveBeenCalledTimes(1);

        first.resolve([initialItem]);
        await firstRequest;

        expect(service.downloads()).toEqual([initialItem]);
        expect(service.isLoadingDownloads()).toBe(true);
        expect(service.hasLoadedDownloads()).toBe(true);
        expect(electron.downloadsGetList).toHaveBeenCalledTimes(2);

        second.resolve([latestItem]);
        await secondRequest;

        expect(service.downloads()).toEqual([latestItem]);
        expect(service.isLoadingDownloads()).toBe(false);
        expect(electron.downloadsGetList).toHaveBeenNthCalledWith(1);
        expect(electron.downloadsGetList).toHaveBeenNthCalledWith(2);
    });

    it('coalesces update storms without starving a queued refresh caller', async () => {
        const initialItem = createDownload(1, 'playlist-initial');
        const preflightItem = createDownload(2, 'playlist-preflight');
        const broadcastItem = createDownload(3, 'playlist-broadcast');
        const first = createDeferred<DownloadItem[]>();
        const second = createDeferred<DownloadItem[]>();
        const third = createDeferred<DownloadItem[]>();
        const electron = {
            downloadsGetList: jest
                .fn()
                .mockReturnValueOnce(first.promise)
                .mockReturnValueOnce(second.promise)
                .mockReturnValueOnce(third.promise),
        };
        testWindow.electron = electron;
        const service = createService();
        let preflightSettled = false;

        const firstRequest = service.loadDownloads();
        const preflightRequest = service.loadDownloads().finally(() => {
            preflightSettled = true;
        });

        expect(electron.downloadsGetList).toHaveBeenCalledTimes(1);

        first.resolve([initialItem]);
        await firstRequest;

        expect(electron.downloadsGetList).toHaveBeenCalledTimes(2);
        expect(preflightSettled).toBe(false);

        const broadcastRequest = service.loadDownloads();
        expect(electron.downloadsGetList).toHaveBeenCalledTimes(2);

        second.resolve([preflightItem]);
        await preflightRequest;

        expect(preflightSettled).toBe(true);
        expect(service.downloads()).toEqual([preflightItem]);
        expect(electron.downloadsGetList).toHaveBeenCalledTimes(3);

        third.resolve([broadcastItem]);
        await broadcastRequest;

        expect(service.downloads()).toEqual([broadcastItem]);
    });

    it('reports paused content and resumes it by content identity', async () => {
        const pausedItem = {
            ...createDownload(7),
            status: 'paused' as DownloadItem['status'],
        };
        const service = createService([
            pausedItem,
            createDownload(8),
        ]) as unknown as DownloadsService;
        const resumeDownload = jest.fn().mockResolvedValue({ success: true });
        (service as unknown as { resumeDownload: jest.Mock }).resumeDownload =
            resumeDownload;

        expect(service.isPaused(7, 'playlist-1', 'vod')).toBe(true);
        expect(service.isPaused(8, 'playlist-1', 'vod')).toBe(false);

        await expect(
            service.resumeDownloadByContent(7, 'playlist-1', 'vod')
        ).resolves.toEqual({ success: true });
        expect(resumeDownload).toHaveBeenCalledWith(7);
    });

    it('only exposes completed files that are currently available', () => {
        const available = {
            ...createDownload(20),
            fileAvailability: 'available' as const,
            filePath: '/downloads/available.mp4',
        };
        const missing = {
            ...createDownload(21),
            fileAvailability: 'missing' as const,
            filePath: '/downloads/missing.mp4',
        };
        const service = createService([
            available,
            missing,
        ]) as unknown as DownloadsService;

        expect(service.isDownloaded(20, 'playlist-1', 'vod')).toBe(true);
        expect(service.getDownloadedFilePath(20, 'playlist-1', 'vod')).toBe(
            '/downloads/available.mp4'
        );
        expect(service.isDownloaded(21, 'playlist-1', 'vod')).toBe(false);
        expect(
            service.getDownloadedFilePath(21, 'playlist-1', 'vod')
        ).toBeUndefined();
    });

    it('rejects resume-by-content when the download is not paused', async () => {
        const service = createService([
            createDownload(8),
        ]) as unknown as DownloadsService;
        const resumeDownload = jest.fn();
        (service as unknown as { resumeDownload: jest.Mock }).resumeDownload =
            resumeDownload;

        await expect(
            service.resumeDownloadByContent(8, 'playlist-1', 'vod')
        ).resolves.toEqual({
            error: 'No paused download found',
            success: false,
        });
        expect(resumeDownload).not.toHaveBeenCalled();
    });
});
