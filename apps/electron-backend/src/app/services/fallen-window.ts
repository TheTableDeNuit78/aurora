/**
 * Aurora's window comes back by itself (idea 200, « L'app revient seule si sa
 * fenêtre tombe »).
 *
 * The page lives in its own process. When that one goes (a crash, no memory
 * left, ended from the Task Manager), Electron leaves an empty window until
 * the app is closed and opened again: here it reloads, on the page it was on
 * (`renderer-reload-fallback.ts` gives the route back). The main process
 * never stopped: downloads go on, and where a film stood was already written.
 *
 * A page that falls as soon as it is back is not reloaded for ever: after
 * three times in a row, a box offers to start Aurora again.
 *
 * A page that no longer answers may only be busy: the box asks, « Wait » by
 * default, and closes by itself when the page answers again.
 */
import { app, dialog } from 'electron';
import { nativeStrings } from './native-strings';

const RELOADS_IN_A_ROW = 3;
/** A page that stood this long is well: the count starts again. */
const STEADY_MS = 60_000;

/** To call for every main window, from its creation. */
export function reviveFallenWindow(win: Electron.BrowserWindow): void {
    const page = win.webContents;
    let reloads = 0;
    let reloadedAt = 0;
    let question: AbortController | null = null;

    page.on('render-process-gone', (_event, details) => {
        question?.abort();
        if (details.reason === 'clean-exit' || win.isDestroyed()) return;
        console.error(
            `Aurora's page stopped (${details.reason}, code ${details.exitCode})`
        );
        const now = Date.now();
        if (now - reloadedAt > STEADY_MS) reloads = 0;
        if (reloads === RELOADS_IN_A_ROW) {
            void offerNewStart(win);
            return;
        }
        reloads += 1;
        reloadedAt = now;
        page.reload();
    });

    win.on('unresponsive', () => {
        // Hidden near the clock, nobody is waiting for it.
        if (question || !win.isVisible()) return;
        const asked = new AbortController();
        question = asked;
        void askToRestart(win, asked.signal).then((restart) => {
            question = null;
            if (!restart || asked.signal.aborted || win.isDestroyed()) return;
            // His own choice, not a page falling again and again. The reload
            // follows from 'render-process-gone', like any other fall.
            reloads = 0;
            page.forcefullyCrashRenderer();
        });
    });
    win.on('responsive', () => question?.abort());
}

async function askToRestart(
    win: Electron.BrowserWindow,
    signal: AbortSignal
): Promise<boolean> {
    const strings = nativeStrings();
    const { response } = await dialog
        .showMessageBox(win, {
            type: 'warning',
            title: 'Aurora',
            message: strings.windowUnresponsiveMessage,
            detail: strings.windowUnresponsiveDetail,
            buttons: [strings.windowRestart, strings.windowWait],
            defaultId: 1,
            cancelId: 1,
            noLink: true,
            signal,
        })
        .catch(() => ({ response: 1 }));
    return response === 0;
}

async function offerNewStart(win: Electron.BrowserWindow): Promise<void> {
    const strings = nativeStrings();
    const { response } = await dialog
        .showMessageBox(win, {
            type: 'error',
            title: 'Aurora',
            message: strings.windowFallenMessage,
            detail: strings.windowFallenDetail,
            buttons: [strings.windowRestart, strings.quit],
            defaultId: 0,
            cancelId: 1,
            noLink: true,
        })
        .catch(() => ({ response: 1 }));
    if (response === 0) app.relaunch();
    app.quit();
}
