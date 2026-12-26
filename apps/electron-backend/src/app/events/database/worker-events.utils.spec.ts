/**
 * 3R-POSITION-ARRET: a write marked « held at quit » keeps the quit waiting
 * while it travels to the database worker; any other request never does.
 */
const mockHandlers = new Map<
    string,
    (event: unknown, ...args: unknown[]) => Promise<unknown>
>();

jest.mock('electron', () => ({
    ipcMain: {
        handle: (
            channel: string,
            handler: (event: unknown, ...args: unknown[]) => Promise<unknown>
        ) => mockHandlers.set(channel, handler),
    },
}));
jest.mock('../../database/connection', () => ({
    getDatabase: jest.fn(async () => ({})),
}));
jest.mock('../../services/database-worker-client', () => ({
    databaseWorkerClient: { request: jest.fn() },
}));

import { databaseWorkerClient } from '../../services/database-worker-client';
import { settleHeldWrites } from '../../services/held-writes';
import { handleWorkerRequest } from './worker-events.utils';

const request = databaseWorkerClient.request as jest.Mock;
const settle = () => new Promise<void>((done) => setImmediate(done));

function answerLater() {
    let answer!: (value: unknown) => void;
    let fail!: (error: unknown) => void;
    request.mockImplementationOnce(
        () =>
            new Promise((ok, ko) => {
                answer = ok;
                fail = ko;
            })
    );
    return {
        answer: (value: unknown) => answer(value),
        fail: (error: unknown) => fail(error),
    };
}

describe('handleWorkerRequest — held at quit (3R-POSITION-ARRET)', () => {
    beforeEach(() => request.mockReset());

    it('a resume point on its way holds the quit until the worker answered, and the page gets the answer', async () => {
        const after = jest.fn();
        handleWorkerRequest(
            'DB_SAVE_PLAYBACK_POSITION',
            (playlistId: string, data: unknown) => ({ playlistId, data }),
            undefined,
            after,
            true
        );
        const worker = answerLater();
        const page = mockHandlers.get('DB_SAVE_PLAYBACK_POSITION')?.(
            {},
            'pl-1',
            { positionSeconds: 63 }
        );

        // Held at once, before the schema wait even ends.
        const waiting = settleHeldWrites();
        expect(waiting).not.toBeNull();
        let done = false;
        void waiting?.then(() => (done = true));
        await settle();
        expect(request).toHaveBeenCalledWith('DB_SAVE_PLAYBACK_POSITION', {
            playlistId: 'pl-1',
            data: { positionSeconds: 63 },
        });
        expect(done).toBe(false);

        worker.answer({ success: true });
        await expect(page).resolves.toEqual({ success: true });
        await settle();
        expect(done).toBe(true);
        expect(after).toHaveBeenCalledTimes(1);
        expect(settleHeldWrites()).toBeNull();
    });

    it('a write that fails: the page still gets the error, and the quit is not held by it any more', async () => {
        const errors = jest.spyOn(console, 'error').mockImplementation(() => {
            // The handler logs the failure; not this test's noise.
        });
        handleWorkerRequest(
            'DB_SAVE_PLAYBACK_POSITIONS_BATCH',
            (playlistId: string, items: unknown[]) => ({ playlistId, items }),
            undefined,
            undefined,
            true
        );
        const worker = answerLater();
        const page = mockHandlers.get('DB_SAVE_PLAYBACK_POSITIONS_BATCH')?.(
            {},
            'pl-1',
            []
        );
        const waiting = settleHeldWrites();
        expect(waiting).not.toBeNull();
        await settle();

        worker.fail(new Error('database is locked'));
        await expect(page).rejects.toThrow('database is locked');
        await expect(waiting).resolves.toBeUndefined();
        expect(settleHeldWrites()).toBeNull();
        errors.mockRestore();
    });

    it('a request not marked (a read) never holds the quit', async () => {
        handleWorkerRequest(
            'DB_GET_PLAYBACK_POSITION',
            (playlistId: string) => ({ playlistId })
        );
        const worker = answerLater();
        const page = mockHandlers.get('DB_GET_PLAYBACK_POSITION')?.({}, 'pl-1');
        expect(settleHeldWrites()).toBeNull();
        await settle();
        worker.answer(null);
        await expect(page).resolves.toBeNull();
    });
});
