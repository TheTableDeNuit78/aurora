import {
    CATEGORY_RELOAD_RETRY_MS,
    readWithOneRetry,
} from './xtream-category-reload';

/**
 * 3R-RELECTURE-RATEE-VIDE-CATEGORIES and 3R-RELECTURE-RATEE-VIDE-LISTES: a
 * failed read (the category lists, or the rows of a ready type) is tried
 * once more after a pause, only while it is still wanted, and never rejects
 * while stillWanted and logFailure do not throw.
 */
describe('readWithOneRetry', () => {
    let log: jest.Mock<void, [unknown]>;

    beforeEach(() => {
        jest.useFakeTimers();
        log = jest.fn<void, [unknown]>();
    });

    afterEach(() => {
        jest.useRealTimers();
    });

    it('returns the first read without waiting', async () => {
        const read = jest.fn<Promise<string>, []>().mockResolvedValue('lists');
        await expect(
            readWithOneRetry(read, () => true, log, 1000)
        ).resolves.toBe('lists');
        expect(read).toHaveBeenCalledTimes(1);
        expect(log).not.toHaveBeenCalled();
        expect(jest.getTimerCount()).toBe(0);
    });

    it('reads once more only after the pause', async () => {
        const failure = new Error('busy');
        const read = jest
            .fn<Promise<string>, []>()
            .mockRejectedValueOnce(failure)
            .mockResolvedValue('lists');
        const result = readWithOneRetry(read, () => true, log, 1000);
        await jest.advanceTimersByTimeAsync(999);
        expect(read).toHaveBeenCalledTimes(1);
        await jest.advanceTimersByTimeAsync(1);
        expect(read).toHaveBeenCalledTimes(2);
        await expect(result).resolves.toBe('lists');
        expect(log).toHaveBeenCalledTimes(1);
        expect(log).toHaveBeenCalledWith(failure);
    });

    it('gives up after the second failure and logs both', async () => {
        const failure = new Error('busy');
        const read = jest.fn<Promise<string>, []>().mockRejectedValue(failure);
        const result = readWithOneRetry(read, () => true, log, 1000);
        await jest.advanceTimersByTimeAsync(1000);
        await expect(result).resolves.toBeNull();
        expect(read).toHaveBeenCalledTimes(2);
        expect(log).toHaveBeenNthCalledWith(1, failure);
        expect(log).toHaveBeenNthCalledWith(2, failure);
        expect(log).toHaveBeenCalledTimes(2);
        expect(jest.getTimerCount()).toBe(0);
    });

    it('neither waits nor reads again when no longer wanted', async () => {
        const failure = new Error('busy');
        const read = jest.fn<Promise<string>, []>().mockRejectedValue(failure);
        await expect(
            readWithOneRetry(read, () => false, log, 1000)
        ).resolves.toBeNull();
        expect(read).toHaveBeenCalledTimes(1);
        expect(jest.getTimerCount()).toBe(0);
        expect(log).toHaveBeenCalledTimes(1);
        expect(log).toHaveBeenCalledWith(failure);
    });

    it('does not read again when no longer wanted at the end of the pause', async () => {
        let wanted = true;
        const failure = new Error('busy');
        const read = jest.fn<Promise<string>, []>().mockRejectedValue(failure);
        const result = readWithOneRetry(read, () => wanted, log, 1000);
        await jest.advanceTimersByTimeAsync(0);
        expect(log).toHaveBeenCalledTimes(1);
        expect(log).toHaveBeenCalledWith(failure);
        expect(jest.getTimerCount()).toBe(1);
        wanted = false;
        await jest.advanceTimersByTimeAsync(1000);
        await expect(result).resolves.toBeNull();
        expect(read).toHaveBeenCalledTimes(1);
        expect(jest.getTimerCount()).toBe(0);
        expect(log).toHaveBeenCalledTimes(1);
    });

    it('waits CATEGORY_RELOAD_RETRY_MS (1 s) when no pause is given', async () => {
        expect(CATEGORY_RELOAD_RETRY_MS).toBe(1000);
        const read = jest
            .fn<Promise<string>, []>()
            .mockRejectedValueOnce(new Error('busy'))
            .mockResolvedValue('lists');
        const result = readWithOneRetry(read, () => true, log);
        await jest.advanceTimersByTimeAsync(CATEGORY_RELOAD_RETRY_MS - 1);
        expect(read).toHaveBeenCalledTimes(1);
        await jest.advanceTimersByTimeAsync(1);
        expect(read).toHaveBeenCalledTimes(2);
        await expect(result).resolves.toBe('lists');
    });

    it('waits the given pause, not the default one', async () => {
        const read = jest
            .fn<Promise<string>, []>()
            .mockRejectedValueOnce(new Error('busy'))
            .mockResolvedValue('lists');
        const result = readWithOneRetry(read, () => true, log, 250);
        await jest.advanceTimersByTimeAsync(249);
        expect(read).toHaveBeenCalledTimes(1);
        await jest.advanceTimersByTimeAsync(1);
        expect(read).toHaveBeenCalledTimes(2);
        await expect(result).resolves.toBe('lists');
    });

    it('logs each failure with its own error', async () => {
        const first = new Error('first');
        const second = new Error('second');
        const read = jest
            .fn<Promise<string>, []>()
            .mockRejectedValueOnce(first)
            .mockRejectedValueOnce(second);
        const result = readWithOneRetry(read, () => true, log, 1000);
        await jest.advanceTimersByTimeAsync(1000);
        await expect(result).resolves.toBeNull();
        expect(log).toHaveBeenCalledTimes(2);
        expect(log).toHaveBeenNthCalledWith(1, first);
        expect(log).toHaveBeenNthCalledWith(2, second);
    });

    it('treats a read that throws at once like a failed read', async () => {
        const failure = new Error('sync');
        const read = jest
            .fn<Promise<string>, []>()
            .mockImplementationOnce(() => {
                throw failure;
            })
            .mockResolvedValue('lists');
        const result = readWithOneRetry(read, () => true, log, 1000);
        await jest.advanceTimersByTimeAsync(1000);
        await expect(result).resolves.toBe('lists');
        expect(read).toHaveBeenCalledTimes(2);
        expect(log).toHaveBeenCalledWith(failure);
        expect(log).toHaveBeenCalledTimes(1);
    });

    it('treats a second read that throws at once like a failed read', async () => {
        const first = new Error('busy');
        const second = new Error('sync');
        const read = jest
            .fn<Promise<string>, []>()
            .mockRejectedValueOnce(first)
            .mockImplementationOnce(() => {
                throw second;
            });
        const result = readWithOneRetry(read, () => true, log, 1000);
        await jest.advanceTimersByTimeAsync(1000);
        expect(read).toHaveBeenCalledTimes(2);
        await expect(result).resolves.toBeNull();
        expect(log).toHaveBeenCalledTimes(2);
        expect(log).toHaveBeenNthCalledWith(1, first);
        expect(log).toHaveBeenNthCalledWith(2, second);
        expect(jest.getTimerCount()).toBe(0);
    });

    it('returns a second read that succeeds even if no longer wanted during it', async () => {
        let wanted = true;
        const failure = new Error('busy');
        const read = jest
            .fn<Promise<string>, []>()
            .mockRejectedValueOnce(failure)
            .mockImplementationOnce(() => {
                wanted = false;
                return Promise.resolve('lists');
            });
        const result = readWithOneRetry(read, () => wanted, log, 1000);
        await jest.advanceTimersByTimeAsync(1000);
        expect(read).toHaveBeenCalledTimes(2);
        await expect(result).resolves.toBe('lists');
        expect(jest.getTimerCount()).toBe(0);
        expect(log).toHaveBeenCalledTimes(1);
        expect(log).toHaveBeenCalledWith(failure);
    });
});
