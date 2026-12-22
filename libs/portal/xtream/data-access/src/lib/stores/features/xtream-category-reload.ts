/**
 * 3R-RELECTURE-RATEE-VIDE-CATEGORIES: a category reload that failed (after a
 * Firebase restore or the daily refresh, among others — a busy database,
 * for example) used to empty the lists until the next reload. Now it keeps
 * the lists on screen and reads once more after a short pause: this
 * constant, in milliseconds. The same goes for the stream rows of each ready
 * type (3R-RELECTURE-RATEE-VIDE-LISTES).
 */
export const CATEGORY_RELOAD_RETRY_MS = 1000;

/**
 * Never rejects as long as stillWanted and logFailure do not throw: null when
 * both reads failed or the read is no longer wanted (checked before and after
 * the pause). A first read that succeeds returns at once, without any timer.
 * A read that succeeds is returned even if no longer wanted: the caller checks.
 */
export async function readWithOneRetry<T>(
    read: () => Promise<T>,
    stillWanted: () => boolean,
    logFailure: (error: unknown) => void,
    retryMs: number = CATEGORY_RELOAD_RETRY_MS
): Promise<T | null> {
    try {
        return await read();
    } catch (error) {
        logFailure(error);
    }
    if (!stillWanted()) return null;
    await new Promise<void>((resolve) => setTimeout(resolve, retryMs));
    if (!stillWanted()) return null;
    try {
        return await read();
    } catch (error) {
        logFailure(error);
        return null;
    }
}
