/**
 * The quit, held while Aurora finishes what it must write: the film's last
 * second (`held-writes.ts`), the TV's, then the backup's last send
 * (`beforeQuitDeferredServices`). The first 'will-quit' waits for them, then
 * the quit starts again and the next one tears everything down. A second
 * quit asked during the wait ends at once: he insists, and each wait is
 * bounded anyway.
 *
 * The quit starts again in a task of its own, never in the reaction of the
 * wait: Electron ignores a quit asked before the one under way has returned,
 * and the reactions of a wait already over run before that. With nothing left
 * to send, « Quit » closed the window and Aurora stayed in memory for good
 * (Hugo, 29 Dec 2026: « il ferme la page mais pas completement l'app »).
 *
 * Meanwhile the process lives on without a window, and opening Aurora again
 * comes back to it (one instance): its window is a new session, not the end
 * of the old one (3R-FERMETURE-INTERROMPUE-2E-SANS-ATTENTE-F5). The quit that
 * was waiting is dropped — it closed that window in front of him —, and the
 * next quit waits for its own writes: before, once one quit had been held,
 * no later one waited for anything.
 */

/** The slice of `Electron.App` the hold needs — injectable for tests. */
export interface QuitHoldApp {
    on(
        event: 'will-quit',
        listener: (event: { preventDefault(): void }) => void
    ): unknown;
    quit(): void;
}

export interface QuitHoldDeps {
    /** What the quit waits for; null when nothing is left to write. */
    beforeQuit(): Promise<void> | null;
    /** The end: nothing runs after it. */
    tearDown(): void;
    /** Calls `listener` for every main window created. */
    onWindowCreated(listener: () => void): void;
}

export function holdQuitUntilSettled(
    app: QuitHoldApp,
    deps: QuitHoldDeps
): void {
    /** What the quit under way waits for, or has waited for. */
    let held: Promise<void> | null = null;
    /** Torn down: the process is ending, no wait quits it again. */
    let ended = false;

    deps.onWindowCreated(() => {
        held = null;
    });

    app.on('will-quit', (event) => {
        const waiting = held ? null : deps.beforeQuit();
        if (waiting) {
            held = waiting;
            event.preventDefault();
            const quitAgain = () => {
                if (!ended && held === waiting) app.quit();
            };
            const later = () => void setImmediate(quitAgain);
            // A failed wait is its own reporter; the quit goes on.
            void waiting.then(later, later);
            return;
        }
        ended = true;
        deps.tearDown();
    });
}
