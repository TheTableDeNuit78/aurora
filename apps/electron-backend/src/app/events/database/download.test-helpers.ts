import type { DownloadTask } from './download-task';

export function createTask(): DownloadTask {
    return {
        directory: '/downloads',
        fileName: 'movie.mp4',
        id: 42,
        url: 'https://example.test/movie.mp4',
    };
}

/**
 * By the clock, never by turns of the event loop: twenty of them are too short
 * on a busy machine, and a pause was judged missing (GitHub, 23 Dec 2026). It
 * gives up before Jest does (5 s): the caller's `expect` then says what is
 * missing.
 */
async function poll(done: () => boolean): Promise<void> {
    const giveUpAt = performance.now() + 4_000;
    while (!done() && performance.now() < giveUpAt) {
        await new Promise<void>((resolve) => setImmediate(resolve));
    }
}

export async function waitForCallCount(
    mock: jest.Mock,
    expectedCallCount: number
): Promise<void> {
    await poll(() => mock.mock.calls.length === expectedCallCount);

    expect(mock).toHaveBeenCalledTimes(expectedCallCount);
}

export async function waitForStatus(
    set: jest.Mock,
    status: string
): Promise<void> {
    await poll(() =>
        set.mock.calls.some(([value]) => value?.status === status)
    );

    expect(set).toHaveBeenCalledWith(expect.objectContaining({ status }));
}

export async function waitForStatusCount(
    set: jest.Mock,
    status: string,
    expectedCount: number
): Promise<void> {
    const seen = () =>
        set.mock.calls.filter(([value]) => value?.status === status);
    await poll(() => seen().length >= expectedCount);

    expect(seen()).toHaveLength(expectedCount);
}
