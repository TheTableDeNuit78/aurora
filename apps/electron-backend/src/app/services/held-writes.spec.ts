/**
 * 3R-POSITION-ARRET: the quit waits for the resume points still on their way
 * to the database worker, never longer than its limit.
 */
import {
    HELD_WRITES_LIMIT_MS,
    holdUntilWritten,
    settleHeldWrites,
} from './held-writes';
import { DB_WRITE_LOCK_WAIT_MS } from '../workers/database-worker.types';

function deferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (error: unknown) => void;
    const promise = new Promise<T>((ok, ko) => {
        resolve = ok;
        reject = ko;
    });
    return { promise, resolve, reject };
}

/** Lets every pending `.then` run. */
const settle = () => new Promise<void>((done) => setImmediate(done));

describe('held writes (3R-POSITION-ARRET)', () => {
    afterEach(() => {
        jest.useRealTimers();
    });

    it('nothing held: the quit goes on at once; a write on its way: waits for it, then lets the quit go — and holds it no more', async () => {
        expect(settleHeldWrites()).toBeNull();
        const write = deferred<{ success: boolean }>();
        expect(holdUntilWritten(write.promise)).toBe(write.promise);

        let done = false;
        const waiting = settleHeldWrites();
        expect(waiting).not.toBeNull();
        void waiting?.then(() => (done = true));
        await settle();
        expect(done).toBe(false);

        write.resolve({ success: true });
        await settle();
        expect(done).toBe(true);
        expect(settleHeldWrites()).toBeNull();
    });

    it('a failed write: the quit goes on, the caller still gets its error, nothing unhandled', async () => {
        const write = deferred<void>();
        const held = holdUntilWritten(write.promise);
        const caller = expect(held).rejects.toThrow('disk full');

        const waiting = settleHeldWrites();
        write.reject(new Error('disk full'));
        await expect(waiting).resolves.toBeUndefined();
        await caller;
        expect(settleHeldWrites()).toBeNull();
    });

    it('waits for every write held, not only the first', async () => {
        const first = deferred<void>();
        const second = deferred<void>();
        holdUntilWritten(first.promise);
        holdUntilWritten(second.promise);

        let done = false;
        void settleHeldWrites()?.then(() => (done = true));
        first.resolve();
        await settle();
        expect(done).toBe(false);
        second.resolve();
        await settle();
        expect(done).toBe(true);
    });

    it('a write that never answers: the quit waits its limit, no more', async () => {
        jest.useFakeTimers();
        const stuck = deferred<void>();
        holdUntilWritten(stuck.promise);

        let done = false;
        void settleHeldWrites()?.then(() => (done = true));
        await jest.advanceTimersByTimeAsync(HELD_WRITES_LIMIT_MS - 1);
        expect(done).toBe(false);
        await jest.advanceTimersByTimeAsync(1);
        expect(done).toBe(true);

        // Released for the next tests.
        stuck.resolve();
        await jest.advanceTimersByTimeAsync(0);
        expect(settleHeldWrites()).toBeNull();
    });

    it('a write that answers in time, were it after the whole wait of a base another worker writes (DEFAUT-FAVORI-PERDU-EN-QUITTANT-F8), is waited for and leaves no timer behind', async () => {
        jest.useFakeTimers();
        const write = deferred<void>();
        holdUntilWritten(write.promise);
        const waiting = settleHeldWrites();
        let done = false;
        void waiting?.then(() => (done = true));
        await jest.advanceTimersByTimeAsync(DB_WRITE_LOCK_WAIT_MS);
        expect(done).toBe(false);
        expect(jest.getTimerCount()).toBe(1);

        write.resolve();
        await waiting;
        expect(jest.getTimerCount()).toBe(0);
    });
});
