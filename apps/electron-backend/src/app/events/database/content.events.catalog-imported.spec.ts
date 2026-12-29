/**
 * A film or series import that ends signals the French-sound listening
 * (C142 a), so a new account's titles are listened to without waiting an
 * hour; a live import, or one that fails, does not.
 */
const mockHandlers = new Map<
    string,
    (...args: unknown[]) => Promise<unknown>
>();
const mockRequestWorkerWithEvents = jest.fn();
const mockSignal = jest.fn();
const mockChanged = jest.fn();

jest.mock('electron', () => ({
    ipcMain: {
        handle: (
            channel: string,
            handler: (...args: unknown[]) => Promise<unknown>
        ) => mockHandlers.set(channel, handler),
    },
}));
jest.mock('./worker-events.utils', () => ({
    handleWorkerRequest: jest.fn(),
    requestWorkerWithEvents: (...args: unknown[]) =>
        mockRequestWorkerWithEvents(...args),
}));
jest.mock('../../services/catalog-imported-signal', () => ({
    signalCatalogImported: () => mockSignal(),
    signalCatalogChanged: () => mockChanged(),
}));
const mockGetDatabase = jest.fn();
const mockWorkerRequest = jest.fn();
const mockUpdate = jest.fn();
jest.mock('../../database/connection', () => ({
    getDatabase: () => mockGetDatabase(),
}));
jest.mock('../../services/database-worker-client', () => ({
    databaseWorkerClient: {
        request: (...args: unknown[]) => mockWorkerRequest(...args),
    },
}));
const mockOwnWorker = jest.fn();
jest.mock('../../services/database-worker-of-its-own', () => ({
    askAWorkerOfItsOwn: (...args: unknown[]) => mockOwnWorker(...args),
}));
jest.mock('../../services/xtream-catalog-update', () => ({
    readXtreamList: jest.fn(),
    updateXtreamCatalog: (...args: unknown[]) => mockUpdate(...args),
}));

import './content.events';

describe('DB_SAVE_CONTENT and the French-sound listening (C142 a)', () => {
    const save = (...args: unknown[]) =>
        mockHandlers.get('DB_SAVE_CONTENT')!({}, ...args);

    beforeEach(() => {
        mockRequestWorkerWithEvents.mockReset();
        mockSignal.mockReset();
    });

    it('signals after a film or series import, with the worker answer unchanged', async () => {
        const answer = { success: true, count: 2 };
        mockRequestWorkerWithEvents.mockResolvedValue(answer);

        await expect(
            save('pl-1', [{ stream_id: 1 }], 'movie', 'op-1')
        ).resolves.toBe(answer);
        expect(mockRequestWorkerWithEvents).toHaveBeenCalledWith(
            {},
            'DB_SAVE_CONTENT',
            {
                playlistId: 'pl-1',
                streams: [{ stream_id: 1 }],
                type: 'movie',
                operationId: 'op-1',
            }
        );
        expect(mockSignal).toHaveBeenCalledTimes(1);

        await save('pl-1', [], 'series', 'op-2');
        expect(mockSignal).toHaveBeenCalledTimes(2);
    });

    it('stays silent after a live import, and after one that fails', async () => {
        mockRequestWorkerWithEvents.mockResolvedValue({
            success: true,
            count: 1,
        });
        await save('pl-1', [], 'live', 'op-3');
        expect(mockSignal).not.toHaveBeenCalled();

        const error = new Error('synthetic worker failure');
        mockRequestWorkerWithEvents.mockRejectedValue(error);
        jest.spyOn(console, 'error').mockImplementation(() => undefined);
        await expect(save('pl-1', [], 'movie', 'op-4')).rejects.toBe(error);
        expect(mockSignal).not.toHaveBeenCalled();
    });

    it("3R-TEL-CATALOGUE: any saved type, the live channels too, tells the phone's copy — a failed save does not", async () => {
        mockChanged.mockReset();
        mockRequestWorkerWithEvents.mockResolvedValue({ success: true });
        await save('pl-1', [], 'live', 'op-5');
        expect(mockChanged).toHaveBeenCalledTimes(1);
        await save('pl-1', [], 'movie', 'op-6');
        expect(mockChanged).toHaveBeenCalledTimes(2);

        mockRequestWorkerWithEvents.mockRejectedValue(new Error('synthetic'));
        jest.spyOn(console, 'error').mockImplementation(() => undefined);
        await expect(save('pl-1', [], 'series', 'op-7')).rejects.toThrow();
        expect(mockChanged).toHaveBeenCalledTimes(2);
    });
});

describe('XTREAM_UPDATE_CATALOG (R5)', () => {
    const update = (request: Record<string, unknown>) => {
        const handler = mockHandlers.get('XTREAM_UPDATE_CATALOG');
        if (!handler) throw new Error('XTREAM_UPDATE_CATALOG not registered');
        return handler({}, request);
    };
    const request = {
        playlistId: 'pl-1',
        types: ['live', 'movie'],
        url: 'http://principal.invalid',
        username: 'u',
        password: 'p',
    };
    const counts = {
        applied: true,
        updated: 0,
        removed: 0,
        categoriesAdded: 0,
        categoriesRenamed: 0,
        categoriesRemoved: 0,
    };

    beforeEach(() => {
        mockSignal.mockReset();
        mockUpdate.mockReset();
        mockWorkerRequest.mockReset().mockResolvedValue(true);
        mockOwnWorker.mockReset();
        mockGetDatabase.mockReset().mockResolvedValue({});
    });

    /** « Actualiser » on one catalog, its two lists downloaded. */
    const syncing = (type: string, acceptShrunk = false) =>
        mockUpdate.mockImplementation(async (_request, deps) => ({
            types: [
                {
                    type,
                    downloaded: true,
                    ...(await deps.sync(
                        'pl-1',
                        type,
                        new Uint8Array([91, 93]),
                        new Uint8Array([91, 93]),
                        acceptShrunk
                    )),
                },
            ],
        }));
    const lists = {
        categories: new Uint8Array([91, 93]),
        streams: new Uint8Array([91, 93]),
    };

    // 5-ACTUALISER-CATALOGUE-A-PART-F3: the comparison took 665 ms in the
    // worker every click that needs the base waits for.
    it('compares the catalog in a worker of its own, the app’s one told before and after', async () => {
        const order: string[] = [];
        mockWorkerRequest.mockImplementation(async (operation) => {
            order.push(operation);
            return true;
        });
        mockOwnWorker.mockImplementation(async (operation) => {
            order.push(`apart: ${operation}`);
            return { ...counts, added: 3 };
        });
        syncing('live');
        await expect(update(request)).resolves.toEqual({
            types: [{ type: 'live', downloaded: true, ...counts, added: 3 }],
        });
        expect(order).toEqual([
            'DB_BEGIN_CATALOG_SYNC_APART',
            'apart: DB_SYNC_XTREAM_CATALOG_APART',
            'DB_END_CATALOG_SYNC_APART',
        ]);
        expect(mockOwnWorker.mock.calls[0][1]).toEqual({
            playlistId: 'pl-1',
            type: 'live',
            ...lists,
        });
        const [[, begun], [, ended]] = mockWorkerRequest.mock.calls;
        expect(begun).toEqual({
            playlistId: 'pl-1',
            type: 'live',
            mark: expect.any(String),
        });
        expect(ended).toEqual({ mark: begun.mark });
        expect(mockSignal).not.toHaveBeenCalled();
    });

    it('tells the app’s worker of the end of an update that failed, and gives its error', async () => {
        jest.spyOn(console, 'error').mockImplementation(() => undefined);
        jest.spyOn(console, 'warn').mockImplementation(() => undefined);
        mockOwnWorker.mockRejectedValue(new Error('synthetic'));
        syncing('movie');
        await expect(update(request)).rejects.toThrow('synthetic');
        expect(mockWorkerRequest).toHaveBeenLastCalledWith(
            'DB_END_CATALOG_SYNC_APART',
            { mark: expect.any(String) }
        );

        // The app's worker gone meanwhile: the update done stays done.
        mockOwnWorker.mockResolvedValue({ ...counts, added: 0 });
        mockWorkerRequest
            .mockResolvedValueOnce(true)
            .mockRejectedValueOnce(new Error('worker gone'));
        await expect(update(request)).resolves.toMatchObject({
            types: [{ type: 'movie', applied: true }],
        });
    });

    it('leaves a first import to the app’s worker', async () => {
        mockWorkerRequest
            .mockResolvedValueOnce(false)
            .mockResolvedValueOnce({ ...counts, added: 2 });
        syncing('movie');
        await update(request);
        expect(mockWorkerRequest).toHaveBeenCalledTimes(2);
        expect(mockWorkerRequest).toHaveBeenLastCalledWith(
            'DB_SYNC_XTREAM_CATALOG',
            { playlistId: 'pl-1', type: 'movie', ...lists }
        );
        expect(mockOwnWorker).not.toHaveBeenCalled();
    });

    it('signals only for new films or series', async () => {
        mockUpdate.mockResolvedValue({
            types: [
                { type: 'movie', downloaded: true, ...counts, added: 0 },
                { type: 'series', downloaded: false },
            ],
        });
        await update(request);
        expect(mockSignal).not.toHaveBeenCalled();

        mockUpdate.mockResolvedValue({
            types: [{ type: 'movie', downloaded: true, ...counts, added: 2 }],
        });
        await update(request);
        expect(mockSignal).toHaveBeenCalledTimes(1);
    });

    it("3R-TEL-CATALOGUE: tells the phone's copy of any change — live, removed, renamed — never of an update that changed nothing", async () => {
        mockChanged.mockReset();
        const outcome = (...types: Record<string, unknown>[]) =>
            mockUpdate.mockResolvedValueOnce({ types });
        const unchanged = { ...counts, added: 0 };

        // Nothing changed, a type not downloaded, a guard that kept it.
        outcome(
            { type: 'live', downloaded: true, ...unchanged },
            { type: 'movie', downloaded: false }
        );
        await update(request);
        outcome({
            type: 'movie',
            downloaded: true,
            ...unchanged,
            applied: false,
            removed: 5,
        });
        await update(request);
        expect(mockChanged).not.toHaveBeenCalled();

        // Each kind of change, alone, on the live channels as on films.
        const kinds = [
            'added',
            'updated',
            'removed',
            'categoriesAdded',
            'categoriesRenamed',
            'categoriesRemoved',
        ];
        for (const kind of kinds) {
            outcome({
                type: 'live',
                downloaded: true,
                ...unchanged,
                [kind]: 1,
            });
            await update(request);
        }
        expect(mockChanged).toHaveBeenCalledTimes(kinds.length);
        // The live channels never start the French-sound listening.
        expect(mockSignal).not.toHaveBeenCalled();
    });

    it('tells the worker a short list is accepted only when Hugo clicked « Appliquer quand même » (C221 c)', async () => {
        syncing('movie', true);
        await update({ ...request, acceptShrunk: ['movie'] });
        expect(mockOwnWorker).toHaveBeenCalledWith(
            'DB_SYNC_XTREAM_CATALOG_APART',
            expect.objectContaining({ type: 'movie', acceptShrunk: true })
        );
    });

    it('runs one update at a time per account, even when the first fails', async () => {
        const order: string[] = [];
        let releaseFirst: () => void = () => undefined;
        mockUpdate
            .mockImplementationOnce(async () => {
                order.push('first starts');
                await new Promise<void>((resolve) => (releaseFirst = resolve));
                order.push('first fails');
                throw new Error('synthetic');
            })
            .mockImplementationOnce(async () => {
                order.push('second starts');
                return { types: [] };
            });
        jest.spyOn(console, 'error').mockImplementation(() => undefined);
        const first = update(request);
        const second = update(request);
        await new Promise((resolve) => setImmediate(resolve));
        expect(order).toEqual(['first starts']);
        releaseFirst();
        await expect(first).rejects.toThrow('synthetic');
        await expect(second).resolves.toEqual({ types: [] });
        expect(order).toEqual(['first starts', 'first fails', 'second starts']);
    });
});
