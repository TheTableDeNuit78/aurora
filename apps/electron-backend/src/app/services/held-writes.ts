/**
 * 3R-POSITION-ARRET (Hugo, 30 Nov 2026 at 20:04: « au moment où je quitte la
 * série ou le film, ça doit bien enregistrer la dernière position […] il ne
 * faudrait vraiment pas créer d'erreur et rien oublier »).
 *
 * Closing Aurora's window quits the app on Windows. The page writes the last
 * second of the film or episode as its window goes (`pagehide`), and that
 * write still travels to the database worker when 'will-quit' comes — then
 * the worker shuts down and the write would be lost. The quit waits for the
 * writes held here, never longer than `HELD_WRITES_LIMIT_MS`.
 */

/** The quit never waits longer than this for the held writes. */
export const HELD_WRITES_LIMIT_MS = 1_500;

const inFlight = new Set<Promise<unknown>>();

/** Returns `write` itself; the quit waits for it while it runs. */
export function holdUntilWritten<T>(write: Promise<T>): Promise<T> {
    inFlight.add(write);
    const settled = () => {
        inFlight.delete(write);
    };
    // Both branches handled: a failed write is the caller's to report.
    write.then(settled, settled);
    return write;
}

/**
 * For the quit (`beforeQuitDeferredServices`): null when nothing is held,
 * else settles once every write held now has (failed ones included), or
 * after `limitMs`.
 */
export function settleHeldWrites(
    limitMs: number = HELD_WRITES_LIMIT_MS
): Promise<void> | null {
    if (inFlight.size === 0) return null;
    const writes = [...inFlight];
    return new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, limitMs);
        void Promise.allSettled(writes).then(() => {
            clearTimeout(timer);
            resolve();
        });
    });
}
