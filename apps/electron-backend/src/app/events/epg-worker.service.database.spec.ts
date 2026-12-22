/**
 * 4-24 a2: no guide worker opens the base before the app has — its open may
 * set an unreadable base aside, and a worker holding the file would stop the
 * move (its WAL pragma also writes into the file). Once the base is open,
 * workers start at once, as before.
 */
const mockWorkerInstances: import('node:events').EventEmitter[] = [];
const mockIsDatabaseOpen = jest.fn();
const mockGetDatabase = jest.fn();

jest.mock('electron', () => ({
    app: { isPackaged: false, getAppPath: () => '/mock/app.asar' },
    BrowserWindow: { getAllWindows: () => [] },
}));

jest.mock('worker_threads', () => {
    const { EventEmitter } = require('events') as typeof import('node:events');

    class MockWorker extends EventEmitter {
        postMessage = jest.fn();
        terminate = jest.fn().mockResolvedValue(0);
    }

    return {
        Worker: jest.fn().mockImplementation(() => {
            const worker = new MockWorker();
            mockWorkerInstances.push(worker);
            return worker;
        }),
    };
});

jest.mock('../workers/worker-runtime-paths', () => ({
    resolveWorkerRuntimeBootstrap: () => ({
        workerPath: '/mock/workers/epg-parser.worker.js',
        nativeModuleSearchPaths: [],
    }),
}));

jest.mock('../database/connection', () => ({
    isDatabaseOpen: () => mockIsDatabaseOpen(),
    getDatabase: () => mockGetDatabase(),
}));

import { retireEpgSource } from './epg-source-generation';
import { EpgWorkerService } from './epg-worker.service';

const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

/** The app's open, still running: resolved or rejected by the test. */
function pendingOpen() {
    let open!: () => void;
    let fail!: (error: Error) => void;
    mockIsDatabaseOpen.mockReturnValue(false);
    mockGetDatabase.mockReturnValue(
        new Promise((resolve, reject) => {
            open = () => {
                mockIsDatabaseOpen.mockReturnValue(true);
                resolve({});
            };
            fail = reject;
        })
    );
    return { open: () => open(), fail: (error: Error) => fail(error) };
}

describe('EpgWorkerService waits for the app to open the base (4-24 a2)', () => {
    const url = 'https://example.com/guide.xml';
    let service: EpgWorkerService;
    let progress: jest.SpyInstance;
    let consoleLogSpy: jest.SpyInstance;
    let consoleErrorSpy: jest.SpyInstance;

    beforeEach(() => {
        jest.clearAllMocks();
        mockWorkerInstances.length = 0;
        consoleLogSpy = jest.spyOn(console, 'log').mockImplementation();
        consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation();
        service = new EpgWorkerService('[Test EPG]', 1000);
        progress = jest.spyOn(service, 'sendProgressToRenderer');
    });

    afterEach(() => {
        consoleLogSpy.mockRestore();
        consoleErrorSpy.mockRestore();
        // Every worker a test starts is stopped by its end: an import left
        // running fires its real 1 s timeout after this file, into another
        // suite's run (« Cannot log after tests are done »).
        for (const worker of mockWorkerInstances)
            expect(
                (worker as unknown as { terminate: jest.Mock }).terminate
            ).toHaveBeenCalled();
    });

    it('starts no import before the base is open, then starts it', async () => {
        const base = pendingOpen();
        const fetch = service.fetchEpgFromUrl(url);
        await flush();
        expect(mockWorkerInstances).toHaveLength(0);

        base.open();
        await flush();
        expect(mockWorkerInstances).toHaveLength(1);
        mockWorkerInstances[0].emit('message', {
            type: 'EPG_COMPLETE',
            stats: { totalChannels: 1, totalPrograms: 1 },
        });
        await expect(fetch).resolves.toBeUndefined();
    });

    it('an import whose base will not open: its row says why, and no worker opens the file', async () => {
        const base = pendingOpen();
        const fetch = service.fetchEpgFromUrl(url);
        await flush();
        const notKept = new Error('The database could not be set aside');
        base.fail(notKept);
        await expect(fetch).rejects.toBe(notKept);
        expect(mockWorkerInstances).toHaveLength(0);
        expect(progress).toHaveBeenLastCalledWith(
            url,
            'error',
            undefined,
            'The database could not be set aside'
        );
    });

    it('a source removed while the base opens ends cancelled, without a worker', async () => {
        const base = pendingOpen();
        const fetch = service.fetchEpgFromUrl(url);
        await flush();
        retireEpgSource(url);
        base.open();
        await expect(fetch).resolves.toBeUndefined();
        expect(mockWorkerInstances).toHaveLength(0);
        expect(progress.mock.calls.at(-1)?.[1]).toBe('cancelled');
    });

    it('a clear waits for the base too, then runs', async () => {
        const base = pendingOpen();
        const clear = service.clearEpgDataForSource(url);
        await flush();
        expect(mockWorkerInstances).toHaveLength(0);

        base.open();
        await flush();
        expect(mockWorkerInstances).toHaveLength(1);
        mockWorkerInstances[0].emit('message', { type: 'CLEAR_COMPLETE' });
        await expect(clear).resolves.toBeUndefined();
    });

    it('a clear whose base will not open fails with it, without a worker', async () => {
        const base = pendingOpen();
        const clear = service.clearEpgData();
        await flush();
        expect(mockGetDatabase).toHaveBeenCalledTimes(1);
        const notKept = new Error('The database could not be set aside');
        base.fail(notKept);
        await expect(clear).rejects.toBe(notKept);
        expect(mockWorkerInstances).toHaveLength(0);
    });

    it('once the base is open, an import starts at once, without asking again', async () => {
        mockIsDatabaseOpen.mockReturnValue(true);
        const fetch = service.fetchEpgFromUrl(url);
        expect(mockWorkerInstances).toHaveLength(1);
        expect(mockGetDatabase).not.toHaveBeenCalled();
        mockWorkerInstances[0].emit('message', {
            type: 'EPG_COMPLETE',
            stats: { totalChannels: 1, totalPrograms: 1 },
        });
        await expect(fetch).resolves.toBeUndefined();
    });
});
