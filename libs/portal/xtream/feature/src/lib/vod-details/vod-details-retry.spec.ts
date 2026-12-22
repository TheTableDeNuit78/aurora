import { createVodDetailRetry } from './vod-details-retry';

function createDeferred() {
    let resolve!: () => void;
    let reject!: (reason?: unknown) => void;
    const promise = new Promise<void>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return { promise, resolve, reject };
}

// C139 a (Hugo, 25 Nov 2026 at 15:52): « Réessayer » on a film's sheet whose
// provider sent no detail.
describe('createVodDetailRetry', () => {
    it('asks the film again past its kept answer, greyed until it is handled', async () => {
        const answer = createDeferred();
        const store = {
            fetchVodDetailsWithMetadata: jest.fn(() => answer.promise),
        };
        const retry = createVodDetailRetry({
            store,
            vodId: () => 650020,
            categoryId: () => 235,
        });
        expect(retry.pending()).toBe(false);

        const done = retry.retry();
        expect(store.fetchVodDetailsWithMetadata).toHaveBeenCalledWith({
            vodId: '650020',
            categoryId: 235,
            refresh: true,
        });
        expect(retry.pending()).toBe(true);

        // A second press while it asks does nothing.
        await retry.retry();
        expect(store.fetchVodDetailsWithMetadata).toHaveBeenCalledTimes(1);

        answer.resolve();
        await done;
        expect(retry.pending()).toBe(false);
    });

    it('comes back even when the request throws', async () => {
        const store = {
            fetchVodDetailsWithMetadata: jest.fn(() =>
                Promise.reject(new Error('boom'))
            ),
        };
        const retry = createVodDetailRetry({
            store,
            vodId: () => 7,
            categoryId: () => 1,
        });

        await expect(retry.retry()).rejects.toThrow('boom');
        expect(retry.pending()).toBe(false);
    });

    it('reads the film shown at the press, not at its creation', async () => {
        let vodId = 1;
        const store = {
            fetchVodDetailsWithMetadata: jest.fn(() => Promise.resolve()),
        };
        const retry = createVodDetailRetry({
            store,
            vodId: () => vodId,
            categoryId: () => 9,
        });
        vodId = 2;

        await retry.retry();
        expect(store.fetchVodDetailsWithMetadata).toHaveBeenCalledWith(
            expect.objectContaining({ vodId: '2' })
        );
    });
});
