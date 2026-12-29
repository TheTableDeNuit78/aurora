/**
 * IPC handlers of the app's window: fullscreen (F11), the mini out of the app,
 * and the theme mode of Windows' own title bar (choice C50 A). Each handler
 * resolves the window from the calling WebContents so it works without
 * coupling to the static main-window reference.
 */

import { BrowserWindow, ipcMain } from 'electron';
import {
    WINDOW_FOCUS_APP,
    WINDOW_MINI_FLOAT_ON_TOP,
    WINDOW_PHOTOGRAPH_PICTURE,
    WINDOW_SET_NATIVE_THEME,
    WINDOW_TOGGLE_FULLSCREEN,
} from '@iptvnator/shared/interfaces/ipc-commands';
import { setMiniFloatOnTop } from '../services/mini-float-window';
import { toggleFullScreen } from '../services/native-fullscreen-transitions';
import { photographPicture } from '../services/picture-photo';
import { focusExistingWindow } from '../services/single-instance';
import {
    applyNativeThemeMode,
    normalizeNativeThemeMode,
} from '../services/native-title-bar';
import { NATIVE_THEME_MODE, store } from '../services/store.service';

interface WindowState {
    isMaximized: boolean;
    isFullScreen: boolean;
}

function getSenderWindow(
    event: Electron.IpcMainInvokeEvent
): Electron.BrowserWindow | null {
    const win = BrowserWindow.fromWebContents(event.sender);
    return win && !win.isDestroyed() ? win : null;
}

export default class WindowEvents {
    static bootstrapWindowEvents(): Electron.IpcMain {
        return ipcMain;
    }
}

// F11. This is the exit path from a fullscreen launch, where the title bar is
// hidden. The transition tracker decides against the pending target while a
// transition (including the startup fullscreen) is still in flight, so two
// quick presses stay an enter-then-exit. It reports the requested state.
ipcMain.handle(WINDOW_TOGGLE_FULLSCREEN, (event): WindowState => {
    const win = getSenderWindow(event);

    if (!win) {
        return { isMaximized: false, isFullScreen: false };
    }

    return {
        isMaximized: win.isMaximized(),
        isFullScreen: toggleFullScreen(win),
    };
});

// 4b-1 b — « Ouvrir Aurora » of the mini out of the app: the sender's window
// restored if reduced, shown, and brought to the front (its focus takes the
// mini back in).
ipcMain.handle(WINDOW_FOCUS_APP, (event) => {
    focusExistingWindow(getSenderWindow(event));
});

// 4b-1 b — the pin of the mini out of the app (« Toujours au-dessus »):
// the sender's little window kept on top or let go behind the others.
ipcMain.handle(WINDOW_MINI_FLOAT_ON_TOP, (event, onTop: unknown): boolean =>
    setMiniFloatOnTop(event.sender, onTop === true)
);

// Idea 3 — the picture the calling page shows, never another window's.
ipcMain.handle(WINDOW_PHOTOGRAPH_PICTURE, (event, place: unknown) =>
    photographPicture(event.sender, place)
);

// The app theme's mode for Windows' own title bar (choice C50 A), kept for
// the next start: the bar is drawn before any renderer exists.
ipcMain.handle(WINDOW_SET_NATIVE_THEME, (_event, mode: unknown) => {
    if (applyNativeThemeMode(mode)) {
        store.set(NATIVE_THEME_MODE, normalizeNativeThemeMode(mode));
    }
});
