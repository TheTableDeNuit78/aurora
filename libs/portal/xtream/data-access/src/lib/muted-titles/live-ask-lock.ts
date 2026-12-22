/**
 * R4: one probe at a time on an account. Direct's minute recheck (its muted
 * channels), Direct's background sweep and the home page's each ask on their
 * own; on Hugo's provider a new connection cuts the one running (the 5th
 * window, 29 Nov 2026 at 21:06), and a probe cut before its first byte would
 * read « nothing » — a channel marked muted for nothing. Each ask waits for
 * the one before it on the same account, in the order they came.
 */
const tails = new Map<string, Promise<unknown>>();

export function runLiveAsk<T>(
    playlistId: string,
    ask: () => Promise<T>
): Promise<T> {
    const before = tails.get(playlistId) ?? Promise.resolve();
    const run = before.then(ask, ask);
    const tail = run.then(
        () => undefined,
        () => undefined
    );
    tails.set(playlistId, tail);
    void tail.then(() => {
        if (tails.get(playlistId) === tail) tails.delete(playlistId);
    });
    return run;
}

/** An ask is running or waiting on the account (for its tests). */
export function liveAskBusy(playlistId: string): boolean {
    return tails.has(playlistId);
}
