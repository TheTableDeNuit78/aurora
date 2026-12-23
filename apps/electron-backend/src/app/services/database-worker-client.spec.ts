import type { DatabaseWorkerClient as DatabaseWorkerClientType } from './database-worker-client';

const mockWorkerInstances: any[] = [];
const resolveWorkerRuntimeBootstrap = jest.fn();

jest.mock('electron', () => ({
    app: {
        isPackaged: false,
        getAppPath: () => '/mock/app.asar',
    },
}));

jest.mock('worker_threads', () => {
    const { EventEmitter } = require('events');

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
    resolveWorkerRuntimeBootstrap: (...args: unknown[]) =>
        resolveWorkerRuntimeBootstrap(...args),
}));

// 4-24 c: never a mark beside a real base from a test.
const mockNoteDatabaseDamage = jest.fn();
jest.mock('./database-damage-note', () => ({
    noteDatabaseDamage: (...args: unknown[]) => mockNoteDatabaseDamage(...args),
}));

describe('DatabaseWorkerClient', () => {
    let DatabaseWorkerClient: typeof DatabaseWorkerClientType;
    let clients: DatabaseWorkerClientType[];

    beforeEach(async () => {
        jest.resetModules();
        mockWorkerInstances.length = 0;
        resolveWorkerRuntimeBootstrap.mockReset();
        resolveWorkerRuntimeBootstrap.mockReturnValue({
            workerPath: '/mock/workers/database.worker.js',
            workerPathCandidates: ['/mock/workers/database.worker.js'],
            nativeModuleSearchPaths: [
                '/mock/resources/app.asar.unpacked/node_modules',
            ],
        });
        clients = [];
        ({ DatabaseWorkerClient } = await import('./database-worker-client'));
    });

    afterEach(async () => {
        await Promise.all(
            clients.map((client) => client.shutdown().catch(() => undefined))
        );
    });

    function createClient(): DatabaseWorkerClientType {
        const client = new DatabaseWorkerClient();
        clients.push(client);
        return client;
    }

    async function flushPromises(): Promise<void> {
        await new Promise((resolve) => setImmediate(resolve));
    }

    it('resolves requests after the worker reports ready and returns a response', async () => {
        const client = createClient();
        const requestPromise = client.request('DB_SEARCH_CONTENT', {
            searchTerm: 'matrix',
        });
        const worker = mockWorkerInstances[0];
        const { Worker } = jest.requireMock('worker_threads');

        expect(resolveWorkerRuntimeBootstrap).toHaveBeenCalledWith(
            expect.objectContaining({
                workerFilename: 'database.worker.js',
                developmentWorkerDir: expect.stringContaining('workers'),
            })
        );
        expect(Worker).toHaveBeenCalledWith(expect.any(URL), {
            workerData: {
                nativeModuleSearchPaths: [
                    '/mock/resources/app.asar.unpacked/node_modules',
                ],
                // "Show French content only" is on by default (Hugo, 17 Nov
                // 2026: « coché d'office »).
                frenchContentOnly: true,
            },
        });

        worker.emit('message', { type: 'ready' });
        await flushPromises();

        expect(worker.postMessage).toHaveBeenCalledTimes(1);
        const request = worker.postMessage.mock.calls[0][0];

        worker.emit('message', {
            type: 'response',
            requestId: request.requestId,
            success: true,
            result: [{ id: 1 }],
        });

        await expect(requestPromise).resolves.toEqual([{ id: 1 }]);
    });

    it('seeds a new worker with the French-only setting and pushes each change to the running one', async () => {
        const setting = await import('./french-content-only-setting');
        const { databaseWorkerClient } =
            await import('./database-worker-client');
        clients.push(databaseWorkerClient);
        const { Worker } = jest.requireMock('worker_threads');

        // No worker yet: a change starts none, the next one reads it.
        setting.setFrenchContentOnlySetting(false);
        expect(mockWorkerInstances).toHaveLength(0);
        void databaseWorkerClient
            .request('DB_SEARCH_CONTENT', {})
            .catch(() => undefined);
        expect(Worker).toHaveBeenLastCalledWith(
            expect.any(URL),
            expect.objectContaining({
                workerData: expect.objectContaining({
                    frenchContentOnly: false,
                }),
            })
        );

        const worker = mockWorkerInstances[0];
        setting.setFrenchContentOnlySetting(true);
        setting.setFrenchContentOnlySetting(true);
        expect(
            worker.postMessage.mock.calls.filter(
                ([message]: [{ type: string }]) =>
                    message.type === 'french-content-only'
            )
        ).toEqual([[{ type: 'french-content-only', active: true }]]);
    });

    it('forwards worker events to the pending request callback', async () => {
        const client = createClient();
        const onEvent = jest.fn();
        const requestPromise = client.request(
            'DB_SAVE_CONTENT',
            { playlistId: 'xtream-1', streams: [], type: 'movie' },
            { onEvent }
        );
        const worker = mockWorkerInstances[0];

        worker.emit('message', { type: 'ready' });
        await flushPromises();

        const request = worker.postMessage.mock.calls[0][0];
        const event = {
            operationId: 'op-1',
            operation: 'save-content',
            status: 'progress',
            current: 10,
            total: 100,
        };

        worker.emit('message', {
            type: 'event',
            requestId: request.requestId,
            event,
        });

        expect(onEvent).toHaveBeenCalledWith(event);

        worker.emit('message', {
            type: 'response',
            requestId: request.requestId,
            success: true,
            result: { success: true, count: 10 },
        });

        await expect(requestPromise).resolves.toEqual({
            success: true,
            count: 10,
        });
    });

    it('ignores profiling-only cancel receipts without settling or exposing the pending request', async () => {
        const client = createClient();
        const onEvent = jest.fn();
        const requestPromise = client.request(
            'DB_DELETE_XTREAM_CONTENT',
            { operationId: 'operation-1', playlistId: 'xtream-1' },
            { onEvent }
        );
        const worker = mockWorkerInstances[0];

        worker.emit('message', { type: 'ready' });
        await flushPromises();

        const request = worker.postMessage.mock.calls[0][0];
        worker.emit('message', {
            type: 'performance-cancel-received',
            operationId: 'operation-1',
            requestId: request.requestId,
            epochMs: 123,
        });

        expect(onEvent).not.toHaveBeenCalled();

        const resultIdentity = { success: true };
        worker.emit('message', {
            type: 'response',
            requestId: request.requestId,
            success: true,
            result: resultIdentity,
        });

        await expect(requestPromise).resolves.toBe(resultIdentity);
    });

    describe('SQL statement counts', () => {
        const PERF_CAPTURE_ENV = 'IPTVNATOR_PERF_CAPTURE';
        const originalCapture = process.env[PERF_CAPTURE_ENV];

        afterEach(() => {
            if (originalCapture === undefined) {
                delete process.env[PERF_CAPTURE_ENV];
            } else {
                process.env[PERF_CAPTURE_ENV] = originalCapture;
            }
        });

        async function emitCountsDuringRequest(
            counts: unknown[]
        ): Promise<Record<string, number>> {
            const client = createClient();
            const requestPromise = client.request('DB_GET_APP_STATE', {
                key: 'counts',
            });
            const worker = mockWorkerInstances[0];
            worker.emit('message', { type: 'ready' });
            await flushPromises();
            const request = worker.postMessage.mock.calls[0][0];

            for (const count of counts) {
                worker.emit('message', {
                    type: 'performance-sql-statements',
                    count,
                });
            }
            worker.emit('message', {
                type: 'response',
                requestId: request.requestId,
                success: true,
                result: 'state',
            });

            await expect(requestPromise).resolves.toBe('state');
            const { performanceCounters } = await import('./debug-trace');
            return performanceCounters.read().counters;
        }

        it('adds worker statement counts to main.sqlStatements with capture on', async () => {
            process.env[PERF_CAPTURE_ENV] = '1';

            await expect(
                emitCountsDuringRequest([3, 4, 0, -1, 'x'])
            ).resolves.toEqual({ 'main.sqlStatements': 7 });
        });

        it('counts nothing without the capture flag', async () => {
            delete process.env[PERF_CAPTURE_ENV];

            await expect(emitCountsDuringRequest([3])).resolves.toEqual({});
        });
    });

    it('turns serialized worker errors into rejected Error instances', async () => {
        const client = createClient();
        const requestPromise = client.request('DB_DELETE_PLAYLIST', {
            playlistId: 'xtream-1',
        });
        const worker = mockWorkerInstances[0];

        worker.emit('message', { type: 'ready' });
        await flushPromises();

        const request = worker.postMessage.mock.calls[0][0];
        worker.emit('message', {
            type: 'response',
            requestId: request.requestId,
            success: false,
            error: {
                name: 'SqliteBusyError',
                message: 'database is locked',
                stack: 'stack-trace',
            },
        });

        await expect(requestPromise).rejects.toMatchObject({
            name: 'SqliteBusyError',
            message: 'database is locked',
        });
    });

    it('keeps SQLite’s code on a failed request and hands it to the damage note (4-24 c)', async () => {
        mockNoteDatabaseDamage.mockClear();
        const client = createClient();
        const requestPromise = client.request('DB_DELETE_PLAYLIST', {
            playlistId: 'xtream-1',
        });
        const worker = mockWorkerInstances[0];

        worker.emit('message', { type: 'ready' });
        await flushPromises();

        const request = worker.postMessage.mock.calls[0][0];
        worker.emit('message', {
            type: 'response',
            requestId: request.requestId,
            success: false,
            error: {
                name: 'SqliteError',
                message: 'database disk image is malformed',
                code: 'SQLITE_CORRUPT',
            },
        });

        await expect(requestPromise).rejects.toMatchObject({
            name: 'SqliteError',
            code: 'SQLITE_CORRUPT',
        });
        expect(mockNoteDatabaseDamage).toHaveBeenCalledTimes(1);
        const [noted, source] = mockNoteDatabaseDamage.mock.calls[0];
        expect(noted).toMatchObject({ code: 'SQLITE_CORRUPT' });
        expect(source).toBe('database-worker');
    });

    it('a request that succeeds notes nothing (4-24 c)', async () => {
        mockNoteDatabaseDamage.mockClear();
        const client = createClient();
        const requestPromise = client.request('DB_DELETE_PLAYLIST', {
            playlistId: 'xtream-1',
        });
        const worker = mockWorkerInstances[0];
        worker.emit('message', { type: 'ready' });
        await flushPromises();
        const request = worker.postMessage.mock.calls[0][0];
        worker.emit('message', {
            type: 'response',
            requestId: request.requestId,
            success: true,
            result: null,
        });
        await expect(requestPromise).resolves.toBeNull();
        expect(mockNoteDatabaseDamage).not.toHaveBeenCalled();
    });

    it('preserves AbortError responses from the worker', async () => {
        const client = createClient();
        const requestPromise = client.request('DB_SAVE_CONTENT', {
            playlistId: 'xtream-1',
            streams: [],
            type: 'movie',
        });
        const worker = mockWorkerInstances[0];

        worker.emit('message', { type: 'ready' });
        await flushPromises();

        const request = worker.postMessage.mock.calls[0][0];
        worker.emit('message', {
            type: 'response',
            requestId: request.requestId,
            success: false,
            error: {
                name: 'AbortError',
                message: 'Operation "save-content" was cancelled',
            },
        });

        await expect(requestPromise).rejects.toMatchObject({
            name: 'AbortError',
            message: 'Operation "save-content" was cancelled',
        });
    });

    it('posts cancel messages to the current worker', async () => {
        const client = createClient();
        const requestPromise = client.request('DB_DELETE_PLAYLIST', {
            playlistId: 'xtream-1',
        });
        const worker = mockWorkerInstances[0];

        worker.emit('message', { type: 'ready' });
        await flushPromises();

        await expect(client.cancel('operation-123')).resolves.toEqual({
            success: true,
        });

        expect(worker.postMessage).toHaveBeenCalledWith({
            type: 'cancel',
            operationId: 'operation-123',
        });

        const request = worker.postMessage.mock.calls[0][0];
        worker.emit('message', {
            type: 'response',
            requestId: request.requestId,
            success: true,
            result: { success: true },
        });

        await expect(requestPromise).resolves.toEqual({ success: true });
    });

    it('rejects pending work on worker exit and starts a fresh worker for the next request', async () => {
        const client = createClient();
        const firstRequest = client.request('DB_SEARCH_CONTENT', {
            playlistId: 'xtream-1',
            searchTerm: 'matrix',
            types: ['movie'],
        });
        const firstWorker = mockWorkerInstances[0];

        firstWorker.emit('message', { type: 'ready' });
        await flushPromises();
        firstWorker.emit('exit', 1);

        await expect(firstRequest).rejects.toThrow(
            'Database worker stopped with exit code 1'
        );

        const secondRequest = client.request('DB_SEARCH_CONTENT', {
            playlistId: 'xtream-1',
            searchTerm: 'neo',
            types: ['movie'],
        });
        const secondWorker = mockWorkerInstances[1];

        secondWorker.emit('message', { type: 'ready' });
        await flushPromises();

        const request = secondWorker.postMessage.mock.calls[0][0];
        secondWorker.emit('message', {
            type: 'response',
            requestId: request.requestId,
            success: true,
            result: [],
        });

        await expect(secondRequest).resolves.toEqual([]);
    });

    it.each(['exit', 'error'])(
        'ignores a failed worker’s late %s after restarting',
        async (eventName) => {
            const client = createClient();
            const firstRequest = client.request('DB_SEARCH_CONTENT', {});
            const firstFailure =
                expect(firstRequest).rejects.toThrow('worker failed');
            const firstWorker = mockWorkerInstances[0];
            firstWorker.emit('message', { type: 'ready' });
            await flushPromises();
            firstWorker.emit('error', new Error('worker failed'));
            await firstFailure;

            const secondRequest = client.request('DB_SEARCH_CONTENT', {});
            const secondResult = expect(secondRequest).resolves.toEqual([]);
            const secondWorker = mockWorkerInstances[1];
            secondWorker.emit('message', { type: 'ready' });
            await flushPromises();

            firstWorker.emit(
                eventName,
                eventName === 'exit' ? 1 : new Error('late error')
            );
            const request = secondWorker.postMessage.mock.calls[0][0];
            secondWorker.emit('message', {
                type: 'response',
                requestId: request.requestId,
                success: true,
                result: [],
            });
            await secondResult;
            await client.cancel('operation-2');
            expect(mockWorkerInstances).toHaveLength(2);
        }
    );

    it('ignores a failed worker’s late ready and response messages', async () => {
        const client = createClient();
        const firstRequest = client.request('DB_SEARCH_CONTENT', {});
        const firstFailure =
            expect(firstRequest).rejects.toThrow('worker failed');
        const firstWorker = mockWorkerInstances[0];
        firstWorker.emit('error', new Error('worker failed'));
        await firstFailure;

        const secondRequest = client.request('DB_SEARCH_CONTENT', {});
        const secondResult = expect(secondRequest).resolves.toEqual([]);
        const secondWorker = mockWorkerInstances[1];
        firstWorker.emit('message', { type: 'ready' });
        await flushPromises();
        expect(secondWorker.postMessage).not.toHaveBeenCalled();

        secondWorker.emit('message', { type: 'ready' });
        await flushPromises();
        const request = secondWorker.postMessage.mock.calls[0][0];
        firstWorker.emit('message', {
            type: 'response',
            requestId: request.requestId,
            success: true,
            result: ['stale'],
        });
        secondWorker.emit('message', {
            type: 'response',
            requestId: request.requestId,
            success: true,
            result: [],
        });
        await secondResult;
    });

    it('rejects requests waiting for readiness when shut down', async () => {
        const client = createClient();
        const request = client.request('DB_SEARCH_CONTENT', {});
        const result = expect(request).rejects.toThrow(
            'Database worker shut down'
        );

        await client.shutdown();
        await result;
    });

    it.each(['request', 'cancel'] as const)(
        'rejects a ready %s dispatch when its worker is replaced before the continuation',
        async (kind) => {
            const client = createClient();
            const dispatch = () => {
                if (kind === 'cancel') return client.cancel('operation-1');
                return client.request('DB_SEARCH_CONTENT', {});
            };
            let outcome: unknown = 'pending';
            void dispatch().then(
                () => (outcome = 'resolved'),
                (error) => (outcome = error)
            );
            const firstWorker = mockWorkerInstances[0];
            firstWorker.emit('message', { type: 'ready' });
            const shutdown = client.shutdown();
            const replacementRequest = client.request('DB_SEARCH_CONTENT', {});
            const replacementResult = expect(
                replacementRequest
            ).resolves.toEqual([]);
            const secondWorker = mockWorkerInstances[1];

            await flushPromises();
            const outcomeBeforeReplacementReady = outcome;
            const messagesBeforeReplacementReady =
                secondWorker.postMessage.mock.calls.length;

            secondWorker.emit('message', { type: 'ready' });
            await flushPromises();
            for (const [message] of secondWorker.postMessage.mock.calls) {
                if (message.type !== 'request') continue;
                secondWorker.emit('message', {
                    type: 'response',
                    requestId: message.requestId,
                    success: true,
                    result: [],
                });
            }
            await replacementResult;
            await shutdown;

            expect(outcomeBeforeReplacementReady).toEqual(
                new Error('Database worker shut down or replaced')
            );
            expect(firstWorker.postMessage).not.toHaveBeenCalled();
            expect(messagesBeforeReplacementReady).toBe(0);
        }
    );

    it('handles replacement exits while the previous worker is terminating', async () => {
        const client = createClient();
        const firstRequest = client.request('DB_SEARCH_CONTENT', {});
        const firstWorker = mockWorkerInstances[0];
        firstWorker.emit('message', { type: 'ready' });
        await flushPromises();
        const firstFailure = expect(firstRequest).rejects.toThrow(
            'Database worker shut down'
        );
        let finishTermination!: (code: number) => void;
        firstWorker.terminate.mockImplementation(
            () =>
                new Promise<number>((resolve) => {
                    finishTermination = resolve;
                })
        );
        const shutdown = client.shutdown();
        await firstFailure;

        const secondRequest = client.request('DB_SEARCH_CONTENT', {});
        const secondFailure = expect(secondRequest).rejects.toThrow(
            'Database worker stopped with exit code 1'
        );
        const secondWorker = mockWorkerInstances[1];
        secondWorker.emit('message', { type: 'ready' });
        await flushPromises();
        firstWorker.emit('exit', 0);
        secondWorker.emit('exit', 1);
        finishTermination(0);

        await shutdown;
        await secondFailure;
    });

    describe('prewarm', () => {
        // The first launch read waited for initDatabase() and then for the
        // worker's own start, one after the other; started while the window
        // loads, the worker is ready by the time the schema is.
        it('starts the worker before any request, posts nothing, and the first request reuses it once ready', async () => {
            const client = createClient();
            client.prewarm();
            client.prewarm();
            const { Worker } = jest.requireMock('worker_threads');
            expect(Worker).toHaveBeenCalledTimes(1);
            const worker = mockWorkerInstances[0];
            expect(worker.postMessage).not.toHaveBeenCalled();

            const request = client.request('DB_SEARCH_CONTENT', {});
            await flushPromises();
            expect(worker.postMessage).not.toHaveBeenCalled();

            worker.emit('message', { type: 'ready' });
            await flushPromises();
            expect(mockWorkerInstances).toHaveLength(1);
            const message = worker.postMessage.mock.calls[0][0];
            worker.emit('message', {
                type: 'response',
                requestId: message.requestId,
                success: true,
                result: ['ok'],
            });
            await expect(request).resolves.toEqual(['ok']);
        });

        it('leaves no unhandled rejection when the prewarmed worker fails before any request, and the next request starts a fresh one', async () => {
            const client = createClient();
            client.prewarm();
            mockWorkerInstances[0].emit('error', new Error('boom'));
            await flushPromises();
            await flushPromises();
            // No guard of our own: jest's sandbox keeps a spec's
            // process.on('unhandledRejection') deaf (its `process` is a copy).
            // Jest itself fails this test on a native rejection left unhandled,
            // which node reports during the turns awaited above.

            const request = client.request('DB_SEARCH_CONTENT', {});
            expect(mockWorkerInstances).toHaveLength(2);
            const worker = mockWorkerInstances[1];
            worker.emit('message', { type: 'ready' });
            await flushPromises();
            const message = worker.postMessage.mock.calls[0][0];
            worker.emit('message', {
                type: 'response',
                requestId: message.requestId,
                success: true,
                result: [],
            });
            await expect(request).resolves.toEqual([]);
        });

        // 5-LANCEMENT-BASE-OUVERTE-PENDANT-LA-PAGE-F4: the startup opens the
        // base once the worker has loaded.
        it('says when the worker has loaded, starts none to answer, and never rejects', async () => {
            const client = createClient();
            await expect(client.loaded()).resolves.toBe(false);
            expect(mockWorkerInstances).toHaveLength(0);

            client.prewarm();
            const said: boolean[] = [];
            const loaded = client.loaded().then((is) => said.push(is));
            await flushPromises();
            expect(said).toEqual([]);
            mockWorkerInstances[0].emit('message', { type: 'ready' });
            await loaded;
            expect(said).toEqual([true]);
            await expect(client.loaded()).resolves.toBe(true);

            // Shut down before it loaded (Aurora closed at once), or failed.
            const closing = createClient();
            closing.prewarm();
            const closed = closing.loaded();
            await closing.shutdown();
            await expect(closed).resolves.toBe(false);
            const failing = createClient();
            failing.prewarm();
            const failed = failing.loaded();
            mockWorkerInstances[2].emit('error', new Error('boom'));
            await expect(failed).resolves.toBe(false);
        });

        it('never throws on a worker path error, which the first request still reports', async () => {
            const client = createClient();
            resolveWorkerRuntimeBootstrap.mockImplementation(() => {
                const error = new Error(
                    'Unable to resolve worker "database.worker.js".'
                );
                error.name = 'WorkerPathResolutionError';
                throw error;
            });

            expect(() => client.prewarm()).not.toThrow();
            await expect(
                client.request('DB_SEARCH_CONTENT', {})
            ).rejects.toMatchObject({ name: 'WorkerPathResolutionError' });
        });
    });

    it('rejects requests with actionable worker path errors', async () => {
        const client = createClient();
        resolveWorkerRuntimeBootstrap.mockImplementation(() => {
            const error = new Error(
                'Unable to resolve worker "database.worker.js".\nTried:\n- /missing/database.worker.js'
            );
            error.name = 'WorkerPathResolutionError';
            throw error;
        });

        await expect(
            client.request('DB_SEARCH_CONTENT', { searchTerm: 'matrix' })
        ).rejects.toMatchObject({
            name: 'WorkerPathResolutionError',
            message: expect.stringContaining('database.worker.js'),
        });
    });
});
