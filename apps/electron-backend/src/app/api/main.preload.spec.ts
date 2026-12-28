import {
    DB_WORKER_OPERATIONS,
    DbWorkerOperation,
} from '../workers/database-worker.types';
import {
    APP_MENU_OPEN,
    ACKNOWLEDGE_PLAYLIST_OPEN_REQUEST,
    ANNOUNCE_PLAYLIST_OPEN_LISTENER,
    databaseArguments,
    databaseChannel,
    OPEN_FILE,
    WINDOW_BACK_REQUESTED,
    WINDOW_MINI_FLOAT_POINTER,
} from '@iptvnator/shared/interfaces';
import type {
    AudioRelayOpenPayload,
    DownloadMetadataSnapshot,
    ElectronBridgeApi,
} from '@iptvnator/shared/interfaces';
import {
    dbPreloadCases,
    epgPreloadCases,
    operationId,
} from './main.preload.spec-data';

type ExposedElectronApi = ElectronBridgeApi &
    Record<string, (...args: unknown[]) => unknown>;

type MockIpcRenderer = {
    invoke: jest.Mock;
    on: jest.Mock;
    off: jest.Mock;
    send: jest.Mock;
};

let mockExposedApi: ExposedElectronApi | null;
let mockIpcRenderer: MockIpcRenderer;
let mockGetPathForFile: jest.Mock;

function getExposedApi(): ExposedElectronApi {
    if (!mockExposedApi) {
        throw new Error('Expected preload API to be exposed');
    }

    return mockExposedApi;
}

function callExposedApiMethod(
    api: ExposedElectronApi,
    method: string,
    args: unknown[]
): unknown {
    const callableApi = api as Record<string, (...args: unknown[]) => unknown>;
    return callableApi[method](...args);
}

describe('main preload DB IPC contract', () => {
    beforeEach(async () => {
        jest.resetModules();
        mockExposedApi = null;
        mockGetPathForFile = jest.fn();
        mockIpcRenderer = {
            invoke: jest.fn().mockResolvedValue({ success: true }),
            on: jest.fn(),
            off: jest.fn(),
            send: jest.fn(),
        };

        jest.doMock('electron', () => ({
            contextBridge: {
                exposeInMainWorld: jest.fn(
                    (_name: string, api: ExposedElectronApi) => {
                        mockExposedApi = api;
                    }
                ),
            },
            ipcRenderer: mockIpcRenderer,
            webUtils: {
                getPathForFile: mockGetPathForFile,
            },
        }));

        await import('./main.preload');
    });

    afterEach(() => {
        jest.dontMock('electron');
    });

    it('covers every worker-backed DB operation exposed by the preload bridge', () => {
        const workerChannels = dbPreloadCases
            .map((contractCase) => contractCase.channel)
            .filter(
                (channel): channel is DbWorkerOperation =>
                    channel !== 'DB_CANCEL_OPERATION' &&
                    DB_WORKER_OPERATIONS.includes(channel as DbWorkerOperation)
            );

        expect(new Set(workerChannels)).toEqual(new Set(DB_WORKER_OPERATIONS));
    });

    it.each(dbPreloadCases)(
        '$method invokes $channel with the expected arguments',
        async ({ method, args, channel, forwardedArgs }) => {
            const api = getExposedApi();

            await callExposedApiMethod(api, method, args);

            expect(mockIpcRenderer.invoke).toHaveBeenLastCalledWith(
                channel,
                ...forwardedArgs
            );
            // The phone's page has no bridge: it asks by this rule (4.12).
            if (!method.startsWith('db')) return;
            expect(databaseChannel(method)).toBe(channel);
            const sent = databaseArguments(method, args);
            expect(sent.slice(0, forwardedArgs.length)).toEqual(forwardedArgs);
        }
    );

    it.each(epgPreloadCases)(
        '$method invokes $channel with the expected arguments',
        async ({ method, args, channel, forwardedArgs }) => {
            const api = getExposedApi();

            await callExposedApiMethod(api, method, args);

            expect(mockIpcRenderer.invoke).toHaveBeenLastCalledWith(
                channel,
                ...forwardedArgs
            );
        }
    );

    it('forwards explicit Origin separately from credentials and Referer', async () => {
        const api = getExposedApi();
        await api.setUserAgent(
            undefined,
            'https://referer.example/watch',
            'https://stream.example/live.m3u8',
            undefined,
            'https://explicit.example'
        );
        expect(mockIpcRenderer.invoke).toHaveBeenLastCalledWith(
            'set-user-agent',
            undefined,
            'https://referer.example/watch',
            'https://stream.example/live.m3u8',
            undefined,
            'https://explicit.example'
        );
    });

    it('forwards scoped user-agent override arguments', async () => {
        const api = getExposedApi();

        await api.setUserAgent(
            'ChannelAgent/1.0',
            'https://portal.example/referrer',
            'https://stream.example/live.m3u8'
        );

        expect(mockIpcRenderer.invoke).toHaveBeenLastCalledWith(
            'set-user-agent',
            'ChannelAgent/1.0',
            'https://portal.example/referrer',
            'https://stream.example/live.m3u8',
            undefined,
            undefined
        );
    });

    it('forwards scoped stream credentials alongside the header override', async () => {
        const api = getExposedApi();

        await api.setUserAgent(
            'ChannelAgent/1.0',
            'https://portal.example/referrer',
            'https://stream.example/live.m3u8',
            {
                authorization: 'Bearer TOKEN',
                cookie: 'mac=00%3A1A%3A79%3A00%3A00%3A01',
            }
        );

        expect(mockIpcRenderer.invoke).toHaveBeenLastCalledWith(
            'set-user-agent',
            'ChannelAgent/1.0',
            'https://portal.example/referrer',
            'https://stream.example/live.m3u8',
            {
                authorization: 'Bearer TOKEN',
                cookie: 'mac=00%3A1A%3A79%3A00%3A00%3A01',
            },
            undefined
        );
    });

    it('opens and closes the audio relay, passing only the source and its headers', async () => {
        const api = getExposedApi();

        await api.openAudioRelay?.({
            url: 'http://panel.example/movie/u/p/42.mkv',
            userAgent: 'VLC/3.0',
            referer: 'http://panel.example/',
            origin: null,
            extra: 'dropped',
        } as never);
        expect(mockIpcRenderer.invoke).toHaveBeenLastCalledWith(
            'AUDIO_RELAY_OPEN',
            {
                url: 'http://panel.example/movie/u/p/42.mkv',
                userAgent: 'VLC/3.0',
                referer: 'http://panel.example/',
                origin: null,
            }
        );

        // 5-REPRISE-RELAYEE-PISTES-RELUES-F4: every field of the type, by
        // `Required`. One the bridge forgets is lost without a word: a resume
        // had its film listed again each time, its second never sent.
        const asked: Required<AudioRelayOpenPayload> = {
            url: 'http://panel.example/series/u/p/43.mkv',
            userAgent: null,
            referer: null,
            origin: null,
            convertVideo: true,
            rewrapVideo: true,
            live: true,
            startSeconds: 534.2,
        };
        await api.openAudioRelay?.(asked);
        expect(mockIpcRenderer.invoke).toHaveBeenLastCalledWith(
            'AUDIO_RELAY_OPEN',
            asked
        );

        await api.closeAudioRelay?.('token-1');
        expect(mockIpcRenderer.invoke).toHaveBeenLastCalledWith(
            'AUDIO_RELAY_CLOSE',
            'token-1'
        );

        // C291 b: the film's subtitle lines since `after`.
        await api.readAudioRelaySubtitles?.('token-1', 7);
        expect(mockIpcRenderer.invoke).toHaveBeenLastCalledWith(
            'AUDIO_RELAY_SUBTITLES',
            'token-1',
            7
        );
    });

    it('the TV (C228 d): finds, sends, steers, reads its state and hears each change', async () => {
        const api = getExposedApi();

        await api.castDiscover?.();
        expect(mockIpcRenderer.invoke).toHaveBeenLastCalledWith(
            'CAST_DISCOVER'
        );

        const queue = [
            { url: 'http://panel.example/movie/u/p/42.mkv', title: 'Stardust' },
        ];
        await api.castStart?.({
            deviceId: 'tv-1',
            queue,
            extra: 'dropped',
        } as never);
        expect(mockIpcRenderer.invoke).toHaveBeenLastCalledWith('CAST_START', {
            deviceId: 'tv-1',
            queue,
        });

        await api.castControl?.({ type: 'seek-by', seconds: 30 });
        expect(mockIpcRenderer.invoke).toHaveBeenLastCalledWith(
            'CAST_CONTROL',
            {
                type: 'seek-by',
                seconds: 30,
            }
        );

        await api.castState?.();
        expect(mockIpcRenderer.invoke).toHaveBeenLastCalledWith('CAST_STATE');

        const heard: unknown[] = [];
        const off = api.onCastStatus?.((status) => heard.push(status));
        const [channel, handler] = mockIpcRenderer.on.mock.calls.at(-1) as [
            string,
            (event: unknown, status: unknown) => void,
        ];
        expect(channel).toBe('CAST_STATUS_UPDATE');
        handler({}, { state: 'playing' });
        expect(heard).toEqual([{ state: 'playing' }]);
        off?.();
        expect(mockIpcRenderer.off).toHaveBeenCalledWith(
            'CAST_STATUS_UPDATE',
            handler
        );
    });

    it('opens the fixed application menu without renderer payloads', async () => {
        await getExposedApi().showApplicationMenu?.();
        expect(mockIpcRenderer.invoke).toHaveBeenCalledWith(APP_MENU_OPEN);
    });

    // Aurora has no automatic updates (Hugo, 16 Nov 2026 at 23:35: « Et sup
    // les maj auto aussi »): the bridge offers none of IPTVnator's update
    // commands, so the renderer shows no update UI and asks nothing.
    it('exposes no app update command or status event', () => {
        const api = getExposedApi() as unknown as Record<string, unknown>;

        for (const name of [
            'getAppUpdateStatus',
            'checkForAppUpdate',
            'downloadAppUpdate',
            'installAppUpdate',
            'getAppUpdateReleaseNotes',
            'onAppUpdateStatusChange',
        ]) {
            expect(api[name]).toBeUndefined();
        }
        expect(
            Object.keys(api).filter((name) => /appupdate/i.test(name))
        ).toEqual([]);
    });

    // Aurora shows no app version (Hugo, 17 Nov 2026 at 03:51: « La version
    // de l'app, je m'en fous, tu supprimes »; 3R-CODE-MORT-VERSION-APP-F1):
    // the bridge offers no way to ask for it.
    it('exposes no app version command', () => {
        const api = getExposedApi() as unknown as Record<string, unknown>;

        expect(api['getAppVersion']).toBeUndefined();
        expect(
            Object.keys(api).filter((name) => /version/i.test(name))
        ).toEqual([]);
    });

    // The parental lock left Aurora (Hugo, 17 Nov 2026 at 03:19): the
    // renderer can no longer switch the worker filter or write category locks.
    it('exposes no parental lock or category lock command', () => {
        const api = getExposedApi() as unknown as Record<string, unknown>;

        for (const name of ['setParentalLockState', 'dbSetCategoryLocks']) {
            expect(api[name]).toBeUndefined();
        }
        expect(
            Object.keys(api).filter((name) => /parental|lock/i.test(name))
        ).toEqual([]);
    });

    it('exposes the playlist open-request announcement and push channel', async () => {
        const api = getExposedApi();
        const callback = jest.fn();
        const request = {
            fileName: 'weekend.m3u',
            filePath: '/home/user/weekend.m3u',
            requestId: 'playlist-open-1',
        };

        await api.announcePlaylistOpenListener();
        await api.acknowledgePlaylistOpenRequest(request.requestId);
        const unsubscribe = api.onPlaylistOpenRequest(callback);
        const handler = mockIpcRenderer.on.mock.calls.at(-1)?.[1];

        handler({}, request);
        unsubscribe();

        expect(mockIpcRenderer.invoke).toHaveBeenCalledWith(
            ANNOUNCE_PLAYLIST_OPEN_LISTENER
        );
        expect(mockIpcRenderer.invoke).toHaveBeenCalledWith(
            ACKNOWLEDGE_PLAYLIST_OPEN_REQUEST,
            'playlist-open-1'
        );
        expect(mockIpcRenderer.on).toHaveBeenCalledWith(
            OPEN_FILE,
            expect.any(Function)
        );
        expect(callback).toHaveBeenCalledWith(request);
        expect(mockIpcRenderer.off).toHaveBeenCalledWith(OPEN_FILE, handler);
    });

    it('forwards only the known window Back gesture source', () => {
        const api = getExposedApi();
        const callback = jest.fn();

        const unsubscribe = api.onWindowBackRequested(callback);
        const handler = mockIpcRenderer.on.mock.calls.at(-1)?.[1];

        handler({}, 'app-command');
        handler({}, 'browser-forward');
        handler({}, { source: 'app-command' });
        unsubscribe();

        expect(mockIpcRenderer.on).toHaveBeenCalledWith(
            WINDOW_BACK_REQUESTED,
            expect.any(Function)
        );
        expect(callback.mock.calls).toEqual([['app-command']]);
        expect(mockIpcRenderer.off).toHaveBeenCalledWith(
            WINDOW_BACK_REQUESTED,
            handler
        );
    });

    it('tells whether the mouse is over the little window, and only that (idea 2)', () => {
        const callback = jest.fn();

        const unsubscribe = getExposedApi().onMiniFloatPointer?.(callback);
        const handler = mockIpcRenderer.on.mock.calls.at(-1)?.[1];

        handler({}, true);
        handler({}, { over: true });
        handler({}, false);
        unsubscribe?.();

        expect(mockIpcRenderer.on).toHaveBeenCalledWith(
            WINDOW_MINI_FLOAT_POINTER,
            expect.any(Function)
        );
        expect(callback.mock.calls).toEqual([[true], [false], [false]]);
        expect(mockIpcRenderer.off).toHaveBeenCalledWith(
            WINDOW_MINI_FLOAT_POINTER,
            handler
        );
    });

    it('forwards request-scoped DB operation events and unregisters the listener', () => {
        const api = getExposedApi();
        const callback = jest.fn();
        const event = {
            operationId,
            operation: 'save-content',
            status: 'progress',
            current: 5,
            total: 10,
        };

        const unsubscribe = api.onDbOperationEvent(callback) as () => void;
        const handler = mockIpcRenderer.on.mock.calls.find(
            ([channel]) => channel === 'DB_OPERATION_EVENT'
        )![1];

        handler({}, event);

        expect(mockIpcRenderer.on).toHaveBeenCalledWith(
            'DB_OPERATION_EVENT',
            expect.any(Function)
        );
        expect(callback).toHaveBeenCalledWith(event);

        unsubscribe();

        expect(mockIpcRenderer.off).toHaveBeenCalledWith(
            'DB_OPERATION_EVENT',
            handler
        );
    });

    it('preserves a structured playlist cancellation result across the context bridge', async () => {
        const api = getExposedApi();
        const payload = {
            operationId: 'playlist-refresh-cancelled',
            playlistId: 'playlist-1',
            title: 'Large playlist',
            url: 'http://127.0.0.1/large.m3u',
        };
        const cancelledResult = {
            operationId: payload.operationId,
            type: 'playlist-refresh-cancelled',
        } as const;
        mockIpcRenderer.invoke.mockResolvedValueOnce(cancelledResult);

        await expect(api.refreshPlaylist(payload)).resolves.toEqual(
            cancelledResult
        );
        expect(mockIpcRenderer.invoke).toHaveBeenLastCalledWith(
            'PLAYLIST:REFRESH',
            payload
        );
    });

    it('forwards download metadata updates with the download id', async () => {
        const api = getExposedApi();
        const metadataSnapshot: DownloadMetadataSnapshot = {
            version: 1,
            language: 'en',
            mediaKind: 'movie',
            title: 'Offline title',
        };

        await api.downloadsUpdateMetadata(42, metadataSnapshot);

        expect(mockIpcRenderer.invoke).toHaveBeenLastCalledWith(
            'DOWNLOADS_UPDATE_METADATA',
            42,
            metadataSnapshot
        );
    });

    it('forwards the backup download-folder probe with the folder and returns its answer', async () => {
        const api = getExposedApi();

        expect(api.downloadsFolderExists).toBeDefined();
        mockIpcRenderer.invoke.mockResolvedValueOnce(false);
        const found = api.downloadsFolderExists?.('C:\\Films');
        await expect(found).resolves.toBe(false);

        expect(mockIpcRenderer.invoke).toHaveBeenLastCalledWith(
            'DOWNLOADS_FOLDER_EXISTS',
            'C:\\Films'
        );
        mockIpcRenderer.invoke.mockResolvedValueOnce(true);
        const second = api.downloadsFolderExists?.('C:\\Films');
        await expect(second).resolves.toBe(true);
    });

    it('asks the room on the disk of the download folder (idea 132), and the size of a film’s picture', async () => {
        const space = { freeBytes: 5, ready: [7] };
        mockIpcRenderer.invoke.mockResolvedValueOnce(space);

        await expect(getExposedApi().downloadsDiskSpace?.()).resolves.toBe(
            space
        );
        expect(mockIpcRenderer.invoke).toHaveBeenLastCalledWith(
            'DOWNLOADS_DISK_SPACE'
        );

        const size = { height: 800, width: 1920 };
        mockIpcRenderer.invoke.mockResolvedValueOnce(size);
        await expect(
            getExposedApi().downloadsVideoSize?.('C:\\Films\\Dune.mkv')
        ).resolves.toBe(size);
        expect(mockIpcRenderer.invoke).toHaveBeenLastCalledWith(
            'DOWNLOADS_VIDEO_SIZE',
            'C:\\Films\\Dune.mkv'
        );
    });

    it('asks Windows for a folder, a stop or the lost file, and hears the copy until told not to (idea 145)', async () => {
        const api = getExposedApi();
        mockIpcRenderer.invoke.mockClear();
        await api.downloadsRelocateFiles?.([1, 2]);
        await api.downloadsStopRelocation?.();
        await api.downloadsFindFile?.(3);
        expect(mockIpcRenderer.invoke.mock.calls).toEqual([
            ['DOWNLOADS_RELOCATE_FILES', [1, 2]],
            ['DOWNLOADS_STOP_RELOCATION'],
            ['DOWNLOADS_FIND_FILE', 3],
        ]);

        const heard: unknown[] = [];
        const off = api.onDownloadsRelocateProgress?.((progress) =>
            heard.push(progress)
        );
        const [channel, handler] = mockIpcRenderer.on.mock.calls.at(-1) as [
            string,
            (event: unknown, progress: unknown) => void,
        ];
        const progress = { downloadId: 1, movedBytes: 2, totalBytes: 4 };
        handler({}, progress);
        expect(heard).toEqual([progress]);
        off?.();
        expect([channel, mockIpcRenderer.off.mock.calls.at(-1)]).toEqual([
            'DOWNLOADS_RELOCATE_PROGRESS',
            ['DOWNLOADS_RELOCATE_PROGRESS', handler],
        ]);
    });

    it('forwards the folder the folder dialog opens on, and undefined without one', async () => {
        const api = getExposedApi();
        mockIpcRenderer.invoke.mockClear();

        mockIpcRenderer.invoke.mockResolvedValueOnce('C:\\Films');
        await expect(api.downloadsSelectFolder('C:\\Films')).resolves.toBe(
            'C:\\Films'
        );
        expect(mockIpcRenderer.invoke).toHaveBeenCalledTimes(1);
        expect(mockIpcRenderer.invoke).toHaveBeenLastCalledWith(
            'DOWNLOADS_SELECT_FOLDER',
            'C:\\Films'
        );

        mockIpcRenderer.invoke.mockResolvedValueOnce(null);
        await expect(api.downloadsSelectFolder()).resolves.toBeNull();
        expect(mockIpcRenderer.invoke).toHaveBeenCalledTimes(2);
        expect(mockIpcRenderer.invoke).toHaveBeenLastCalledWith(
            'DOWNLOADS_SELECT_FOLDER',
            undefined
        );
    });

    it('keeps the legacy save-content progress bridge scoped to progress events', () => {
        const api = getExposedApi();
        const callback = jest.fn();

        api.onDbSaveContentProgress(callback);
        const handler = mockIpcRenderer.on.mock.calls.find(
            ([channel]) => channel === 'DB_OPERATION_EVENT'
        )![1];

        handler({}, { operation: 'delete-playlist', status: 'progress' });
        handler({}, { operation: 'save-content', status: 'started' });
        handler(
            {},
            {
                operation: 'save-content',
                status: 'progress',
                current: 25,
                increment: 5,
            }
        );

        expect(callback).toHaveBeenCalledTimes(1);
        expect(callback).toHaveBeenCalledWith(5);

        api.removeDbSaveContentProgress();

        expect(mockIpcRenderer.off).toHaveBeenCalledWith(
            'DB_OPERATION_EVENT',
            handler
        );
    });
});
