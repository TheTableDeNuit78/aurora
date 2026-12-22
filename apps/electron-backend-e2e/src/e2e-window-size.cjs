'use strict';

/**
 * The main window's size, kept whatever the screen (3O-E2E-ECRAN-1024-FENETRE-1280-F2,
 * 14 Dec 2026). The app opens its main window at 1280×720, cut down to the
 * primary display's work area (apps/electron-backend/src/app/app.ts,
 * initMainWindow). With the screen switched off, Windows falls back to
 * 1024×768 (work area 1024×720): the suite then ran in a 1008×681 view
 * instead of 1264×681, and four e2e that pass on a real screen fell on that
 * night's full run (series-hide-muted, downloads-style, os-color-scheme,
 * xtream-epg in UTC). `setBounds` to 1280×720 gives the 1264×681 view of a
 * real screen (probe of 14 Dec 2026 at 04:33, on the hidden desktop).
 *
 * Only a window at that cut-down default size, and only on a screen too
 * small for 1280×720: on a real screen nothing changes, and a window the app
 * opens at another size (saved bounds, fullscreen, the legacy profile reader)
 * is left as it is.
 */

/** The app's own default (app.ts, initMainWindow). */
const APP_MAIN_WINDOW_SIZE = Object.freeze({ width: 1280, height: 720 });

/**
 * The bounds to give a window just created, or null to leave it.
 * @param {{x: number, y: number, width: number, height: number}} workArea the primary display's work area
 * @param {{x: number, y: number, width: number, height: number}} bounds the window's bounds once the app has set it up
 */
function boundsToRestore(workArea, bounds) {
    const { width, height } = APP_MAIN_WINDOW_SIZE;
    if (workArea.width >= width && workArea.height >= height) {
        return null;
    }
    const cutWidth = Math.min(width, workArea.width);
    const cutHeight = Math.min(height, workArea.height);
    if (bounds.width !== cutWidth || bounds.height !== cutHeight) {
        return null;
    }
    return { x: bounds.x, y: bounds.y, width, height };
}

/**
 * Hooks every window the app creates, and looks at it once the app's own
 * synchronous set-up is over. `browser-window-created` is emitted from
 * inside the BrowserWindow constructor; right after it, the app centres a
 * window that has no saved bounds (app.ts, initMainWindow), and on Windows
 * `center()` fits the window back into the work area. A resize made inside
 * the constructor was undone that way: every first launch stayed at 1008×681
 * while the relaunches, which keep their saved bounds and are not centred,
 * reached 1264×681 (the passage of 14 Dec 2026 at 04:52). The window is still
 * hidden then: the app shows it once its document is loaded.
 * @param {import('electron').App} app
 * @param {import('electron').Screen} screen
 * @param {(run: () => void) => unknown} [later] when to look (tests only)
 */
function keepMainWindowSize(app, screen, later = setImmediate) {
    app.on('browser-window-created', (_event, window) => {
        later(() => {
            if (window.isDestroyed()) return;
            const restored = boundsToRestore(
                screen.getPrimaryDisplay().workArea,
                window.getBounds()
            );
            if (restored) {
                window.setBounds(restored);
            }
        });
    });
}

module.exports = { APP_MAIN_WINDOW_SIZE, boundsToRestore, keepMainWindowSize };
