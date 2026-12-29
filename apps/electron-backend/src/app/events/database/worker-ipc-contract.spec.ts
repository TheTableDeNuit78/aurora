import {
    DB_WORKER_OPERATIONS,
    DbOperationEvent,
} from '../../workers/database-worker.types';
import {
    operationId,
    playlistId,
    streams,
    workerIpcContractCases,
} from './worker-ipc-contract.spec-data';

type IpcHandler = (event: MockIpcEvent, ...args: unknown[]) => Promise<unknown>;

type MockIpcEvent = {
    sender: {
        isDestroyed: jest.Mock<boolean, []>;
        send: jest.Mock;
        session: { flushStorageData: jest.Mock };
    };
};

const mockRegisteredHandlers = new Map<string, IpcHandler>();
const mockWorkerRequest = jest.fn();
const mockWorkerCancel = jest.fn();
const mockOwnWorkerRequest = jest.fn();
const mockGetDatabase = jest.fn();

const mockWindowSend = jest.fn();
jest.mock('electron', () => ({
    ipcMain: {
        handle: jest.fn((channel: string, handler: IpcHandler) => {
            mockRegisteredHandlers.set(channel, handler);
        }),
    },
    BrowserWindow: {
        getAllWindows: () => [
            { isDestroyed: () => false, webContents: { send: mockWindowSend } },
            { isDestroyed: () => true, webContents: { send: mockWindowSend } },
        ],
    },
}));

jest.mock('../../services/database-worker-client', () => ({
    databaseWorkerClient: {
        request: (...args: unknown[]) => mockWorkerRequest(...args),
        cancel: (...args: unknown[]) => mockWorkerCancel(...args),
    },
}));

jest.mock('../../services/database-worker-of-its-own', () => ({
    askAWorkerOfItsOwn: (...args: unknown[]) => mockOwnWorkerRequest(...args),
}));

jest.mock('../../database/connection', () => ({
    getDatabase: (...args: unknown[]) => mockGetDatabase(...args),
}));

async function importDatabaseEventModules(): Promise<void> {
    await import('./account-takeover.events');
    await import('./category.events');
    await import('./content.events');
    await import('./favorites.events');
    await import('./playback-position.events');
    await import('./playlist.events');
    await import('./recently-viewed.events');
    await import('./tmdb.events');
    await import('./vod-sources.events');
    await import('./xtream.events');
}

function createIpcEvent(): MockIpcEvent {
    return {
        sender: {
            isDestroyed: jest.fn(() => false),
            send: jest.fn(),
            session: { flushStorageData: jest.fn() },
        },
    };
}

function getHandler(channel: string): IpcHandler {
    const handler = mockRegisteredHandlers.get(channel);

    if (!handler) {
        throw new Error(`Expected IPC handler for ${channel}`);
    }

    return handler;
}

function getLastWorkerRequestCall(): unknown[] {
    return mockWorkerRequest.mock.calls[
        mockWorkerRequest.mock.calls.length - 1
    ];
}

describe('database worker IPC contract', () => {
    it('flushes parked DOM recovery before native catalog deletion', async () => {
        const event = createIpcEvent();
        await getHandler('DB_DELETE_XTREAM_CONTENT')(
            event,
            playlistId,
            operationId
        );
        expect(event.sender.session.flushStorageData).toHaveBeenCalledTimes(1);
        expect(
            event.sender.session.flushStorageData.mock.invocationCallOrder[0]
        ).toBeLessThan(mockWorkerRequest.mock.invocationCallOrder[0]);
    });

    it('3R-ECOUTE-COMPTE-SUPPRIME: an account deleted, or all of them, tells the listening, once the worker is done', async () => {
        const { onAccountsRemoved } =
            await import('../../services/catalog-imported-signal');
        const heard = jest.fn();
        const leave = onAccountsRemoved(heard);
        try {
            await getHandler('DB_DELETE_PLAYLIST')(
                createIpcEvent(),
                playlistId,
                operationId
            );
            expect(heard).toHaveBeenCalledTimes(1);
            expect(heard.mock.invocationCallOrder[0]).toBeGreaterThan(
                mockWorkerRequest.mock.invocationCallOrder[0]
            );
            await getHandler('DB_DELETE_ALL_PLAYLISTS')(
                createIpcEvent(),
                operationId
            );
            expect(heard).toHaveBeenCalledTimes(2);
            // A worker that fails deleted nothing: nothing is told.
            mockWorkerRequest.mockRejectedValueOnce(new Error('locked'));
            await expect(
                getHandler('DB_DELETE_PLAYLIST')(
                    createIpcEvent(),
                    playlistId,
                    operationId
                )
            ).rejects.toThrow('locked');
            expect(heard).toHaveBeenCalledTimes(2);
        } finally {
            leave();
        }
    });

    it("3R-TEL-CATALOGUE: a catalog deleted tells the phone's copy, once the worker is done", async () => {
        // The same module instance as the handlers' (reset before each test).
        const { onCatalogChanged } =
            await import('../../services/catalog-imported-signal');
        const heard = jest.fn();
        const leave = onCatalogChanged(heard);
        try {
            await getHandler('DB_DELETE_XTREAM_CONTENT')(
                createIpcEvent(),
                playlistId,
                operationId
            );
            expect(heard).toHaveBeenCalledTimes(1);
            expect(heard.mock.invocationCallOrder[0]).toBeGreaterThan(
                mockWorkerRequest.mock.invocationCallOrder[0]
            );
        } finally {
            leave();
        }
    });

    it("3R-TEL-CATEGORIES-GERER-F5: a category hidden or shown on the PC tells the phone's copy at once, once the worker is done", async () => {
        const { onCatalogChanged } =
            await import('../../services/catalog-imported-signal');
        const heard = jest.fn();
        const leave = onCatalogChanged(heard);
        try {
            mockWorkerRequest.mockResolvedValueOnce({ success: true });
            await expect(
                getHandler('DB_UPDATE_CATEGORY_VISIBILITY')(
                    createIpcEvent(),
                    [11, 12],
                    true,
                    true
                )
            ).resolves.toEqual({ success: true });
            expect(getLastWorkerRequestCall()).toEqual([
                'DB_UPDATE_CATEGORY_VISIBILITY',
                { categoryIds: [11, 12], hidden: true, explicit: true },
            ]);
            expect(heard).toHaveBeenCalledTimes(1);
            expect(heard.mock.invocationCallOrder[0]).toBeGreaterThan(
                mockWorkerRequest.mock.invocationCallOrder[
                    mockWorkerRequest.mock.invocationCallOrder.length - 1
                ]
            );
            // A worker that fails wrote nothing: nothing is told.
            mockWorkerRequest.mockRejectedValueOnce(new Error('locked'));
            await expect(
                getHandler('DB_UPDATE_CATEGORY_VISIBILITY')(
                    createIpcEvent(),
                    [11],
                    false
                )
            ).rejects.toThrow('locked');
            expect(heard).toHaveBeenCalledTimes(1);
        } finally {
            leave();
        }
    });

    it.each(['', '{"version":1}'])(
        'flushes durable deferred state before writing its native history journal (%s)',
        async (value) => {
            const event = createIpcEvent();
            await getHandler('DB_SET_APP_STATE')(
                event,
                'xtream-history-recovery:p',
                value
            );
            expect(event.sender.session.flushStorageData).toHaveBeenCalledTimes(
                1
            );
            expect(
                event.sender.session.flushStorageData.mock
                    .invocationCallOrder[0]
            ).toBeLessThan(mockWorkerRequest.mock.invocationCallOrder[0]);
        }
    );

    it.each([
        ['workspace:last-route', '/workspace'],
        ['workspace:last-route', ''],
    ])('does not flush unrelated app-state writes (%s)', async (key, value) => {
        const event = createIpcEvent();
        await getHandler('DB_SET_APP_STATE')(event, key, value);
        expect(event.sender.session.flushStorageData).not.toHaveBeenCalled();
    });

    it('keeps the native journal when persisting resolved DOM state fails', async () => {
        const event = createIpcEvent();
        event.sender.session.flushStorageData.mockImplementation(() => {
            throw new Error('storage flush failed');
        });
        await expect(
            getHandler('DB_SET_APP_STATE')(
                event,
                'xtream-history-recovery:p',
                ''
            )
        ).rejects.toThrow('storage flush failed');
        expect(mockWorkerRequest).not.toHaveBeenCalled();
    });

    it.each(['DB_CLEAR_RECENTLY_VIEWED', 'DB_CLEAR_PLAYLIST_RECENT_ITEMS'])(
        '%s persists dormant history before clearing native rows',
        async (channel) => {
            const event = createIpcEvent();
            await getHandler(channel)(event, playlistId);
            expect(event.sender.session.flushStorageData).toHaveBeenCalledTimes(
                1
            );
            expect(
                event.sender.session.flushStorageData.mock
                    .invocationCallOrder[0]
            ).toBeLessThan(mockWorkerRequest.mock.invocationCallOrder[0]);
        }
    );

    it.each(['DB_CLEAR_RECENTLY_VIEWED', 'DB_CLEAR_PLAYLIST_RECENT_ITEMS'])(
        '%s does not acknowledge a clear when dormant state cannot be persisted',
        async (channel) => {
            const event = createIpcEvent();
            event.sender.session.flushStorageData.mockImplementation(() => {
                throw new Error('storage flush failed');
            });
            await expect(
                getHandler(channel)(event, playlistId)
            ).rejects.toThrow('storage flush failed');
            expect(mockWorkerRequest).not.toHaveBeenCalled();
        }
    );

    beforeEach(async () => {
        jest.resetModules();
        mockRegisteredHandlers.clear();
        mockWorkerRequest.mockReset().mockResolvedValue({ success: true });
        mockWorkerCancel.mockReset().mockResolvedValue({ success: true });
        mockOwnWorkerRequest.mockReset().mockResolvedValue([]);
        mockGetDatabase.mockReset().mockResolvedValue({});

        await importDatabaseEventModules();
    });

    it('registers an IPC handler for every worker operation', () => {
        const registeredDbChannels = [...mockRegisteredHandlers.keys()]
            .filter(
                (channel) =>
                    ![
                        'DB_CANCEL_OPERATION',
                        'DB_RECOVER_LEGACY_PLAYLISTS',
                        // R5: the main downloads, then asks the worker.
                        // (The day's update delay and the first TMDB card
                        // pass's have no route: the preload reads them, no
                        // IPC before the first card.)
                        'XTREAM_UPDATE_CATALOG',
                    ].includes(channel)
            )
            .sort();

        expect(registeredDbChannels).toEqual([...DB_WORKER_OPERATIONS].sort());
        expect(mockRegisteredHandlers.has('DB_CANCEL_OPERATION')).toBe(true);
        expect(mockRegisteredHandlers.has('DB_RECOVER_LEGACY_PLAYLISTS')).toBe(
            true
        );
    });

    it.each(workerIpcContractCases)(
        '$operation builds the expected worker request payload',
        async ({ operation, args, payload, forwardsEvents, ownWorker }) => {
            const ipcEvent = createIpcEvent();
            const handler = getHandler(operation);

            await handler(ipcEvent, ...args);

            if (ownWorker) {
                // 5-NOMS-TMDB-CHOIX-BLOQUE-LA-BASE-F6: the clicks waited for
                // its end in the app's worker.
                expect(mockOwnWorkerRequest).toHaveBeenLastCalledWith(
                    operation,
                    payload
                );
                expect(mockWorkerRequest).not.toHaveBeenCalled();
            } else if (forwardsEvents) {
                expect(mockWorkerRequest).toHaveBeenLastCalledWith(
                    operation,
                    payload,
                    { onEvent: expect.any(Function) }
                );
            } else {
                expect(mockWorkerRequest).toHaveBeenLastCalledWith(
                    operation,
                    payload
                );
            }
        }
    );

    it('3R-POSITION-ARRET, DEFAUT-FAVORI-PERDU-EN-QUITTANT-F8: quitting waits for each short write of his on its way — a resume point, a star, a history row, an account — and for nothing else', async () => {
        // The same module instance as the handlers' (reset before each test).
        const { settleHeldWrites } = await import('../../services/held-writes');
        const held = new Set<string>();
        for (const { operation, args } of workerIpcContractCases) {
            const page = getHandler(operation)(createIpcEvent(), ...args);
            if (settleHeldWrites() !== null) held.add(operation);
            await page;
            // Answered: the quit is not held by it any more.
            expect([operation, settleHeldWrites()]).toEqual([operation, null]);
        }
        // Not here: a read, a cache, a long write (an import, an account
        // deleted, a whole list replaced).
        expect([...held].sort()).toEqual([
            'DB_ADD_FAVORITE',
            'DB_ADD_RECENT_ITEM',
            'DB_APPLY_ACCOUNT_TAKEOVER',
            'DB_CLEAR_PLAYBACK_POSITION',
            'DB_CLEAR_PLAYBACK_POSITIONS_BATCH',
            'DB_CLEAR_PLAYLIST_RECENT_ITEMS',
            'DB_CLEAR_RECENTLY_VIEWED',
            'DB_CLEAR_VOD_SOURCE_PIN',
            'DB_CREATE_PLAYLIST',
            'DB_REMOVE_FAVORITE',
            'DB_REMOVE_RECENT_ITEM',
            'DB_REMOVE_RECENT_ITEMS_BATCH',
            'DB_REORDER_GLOBAL_FAVORITES',
            'DB_SAVE_PLAYBACK_POSITION',
            'DB_SAVE_PLAYBACK_POSITIONS_BATCH',
            'DB_SET_APP_STATE',
            'DB_SET_VOD_SOURCE_PIN',
            'DB_UPDATE_CATEGORY_VISIBILITY',
            'DB_UPDATE_PLAYLIST',
            'DB_UPSERT_APP_PLAYLIST',
            'DB_UPSERT_APP_PLAYLISTS',
        ]);
    });

    it('waits for the migrated schema before dispatching to the worker', async () => {
        // The renderer loads BEFORE `initDatabase()` in main.ts, and the
        // worker opens the database file without running any migration. So a
        // query issued during startup on an upgraded install could reach a
        // schema whose newly added columns do not exist yet, and SQLite would
        // reject it with "no such column" — emptying dashboard activity until
        // the next reload. `getDatabase()` resolves the shared init promise.
        let schemaReady = false;
        mockGetDatabase.mockImplementation(async () => {
            schemaReady = true;
            return {};
        });
        mockWorkerRequest.mockImplementation(async () => {
            expect(schemaReady).toBe(true);
            return { success: true };
        });

        await getHandler('DB_GET_RECENTLY_VIEWED')(createIpcEvent());

        expect(mockGetDatabase).toHaveBeenCalled();
        expect(mockWorkerRequest).toHaveBeenCalled();
    });

    it.each(['DB_GET_RECENTLY_VIEWED', 'DB_GET_TMDB_CARD_TITLE_CANDIDATES'])(
        '%s never reaches a worker when the schema cannot be prepared',
        async (channel) => {
            // Failing here rather than querying an unmigrated database: the
            // query would fail anyway, but with an error naming a missing
            // column instead of the real cause.
            mockGetDatabase.mockRejectedValue(new Error('disk full'));

            await expect(getHandler(channel)(createIpcEvent())).rejects.toThrow(
                'disk full'
            );
            expect(mockWorkerRequest).not.toHaveBeenCalled();
            expect(mockOwnWorkerRequest).not.toHaveBeenCalled();
        }
    );

    it('covers every worker operation in the payload contract cases', () => {
        expect(
            new Set(workerIpcContractCases.map(({ operation }) => operation))
        ).toEqual(new Set(DB_WORKER_OPERATIONS));
    });

    it('forwards request-scoped worker events only while the renderer exists', async () => {
        const ipcEvent = createIpcEvent();
        const workerEvent: DbOperationEvent = {
            operationId,
            operation: 'save-content',
            status: 'progress',
            current: 5,
            total: 10,
        };

        await getHandler('DB_SAVE_CONTENT')(
            ipcEvent,
            playlistId,
            streams,
            'movie',
            operationId
        );

        const options = getLastWorkerRequestCall()[2] as {
            onEvent: (event: DbOperationEvent) => void;
        };

        options.onEvent(workerEvent);

        expect(ipcEvent.sender.send).toHaveBeenCalledWith(
            'DB_OPERATION_EVENT',
            workerEvent
        );

        ipcEvent.sender.send.mockClear();
        ipcEvent.sender.isDestroyed.mockReturnValue(true);

        options.onEvent(workerEvent);

        expect(ipcEvent.sender.send).not.toHaveBeenCalled();
    });

    it('tells each open window when a film or series import has ended', async () => {
        // The same module instance as the handlers' (reset before each test).
        const { signalCatalogImported } =
            await import('../../services/catalog-imported-signal');
        mockWindowSend.mockClear();
        signalCatalogImported();
        expect(mockWindowSend).toHaveBeenCalledTimes(1);
        expect(mockWindowSend).toHaveBeenCalledWith('TMDB:CARD_TITLES_KICK');
    });

    it('routes DB cancellation through the worker client cancel channel', async () => {
        const result = await getHandler('DB_CANCEL_OPERATION')(
            createIpcEvent(),
            operationId
        );

        expect(mockWorkerCancel).toHaveBeenCalledWith(operationId);
        expect(result).toEqual({ success: true });
    });
});
