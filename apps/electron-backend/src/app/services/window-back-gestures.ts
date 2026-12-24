import type { ElectronBridgeBackGestureSource } from '@iptvnator/shared/interfaces';
import { WINDOW_BACK_REQUESTED } from '@iptvnator/shared/interfaces/ipc-commands';

/** `app-command` for mouse Back buttons and the Browser Back key. */
const APP_COMMAND_BACK = 'browser-backward';

const SOURCE: ElectronBridgeBackGestureSource = 'app-command';

/**
 * Forwards the window's Back command to the renderer, which runs the
 * workspace header's Back (`WorkspaceBackGesturesService`) or ignores the
 * request. Forward (`browser-forward`) is deliberately not forwarded:
 * Stalker inline details are not history entries, so Forward would skip
 * them.
 */
export function attachWindowBackGestures(win: Electron.BrowserWindow): void {
    win.on('app-command', (_event, command) => {
        if (command !== APP_COMMAND_BACK) return;
        if (win.isDestroyed() || win.webContents.isDestroyed()) return;
        win.webContents.send(WINDOW_BACK_REQUESTED, SOURCE);
    });
}
