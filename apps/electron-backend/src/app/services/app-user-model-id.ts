/**
 * Aurora's AppUserModelID on Windows (4-15-B, Windows' notification of the
 * titles he was waiting for; Hugo, 17 Nov 2026 at 12:27: « me prévenir quand
 * il arrive à un titre attendu »).
 *
 * Windows only shows a notification for an app id it knows. Without one set,
 * Electron makes up `electron.app.<product name>` (application_info_win.cc),
 * which Windows has never heard of: the notification is dropped without a
 * word. The installer's shortcuts already carry `win.appId`
 * (electron-builder.json; NSIS `WinShell::SetLnkAUMI`), so the running
 * process takes the same id — set before the first window, so its taskbar
 * button belongs to that id from the start. The build that is not installed
 * (launched by a desktop shortcut without an id) is made known to Windows by
 * the notifications themselves (`waited-arrival-notices.ts`).
 */

/** electron-builder.json `win.appId` (a spec keeps the two equal). */
export const AURORA_APP_USER_MODEL_ID = 'com.hugo.aurora';

/** The slice of `Electron.App` this needs. */
export interface AppUserModelIdTarget {
    setAppUserModelId(id: string): void;
}

/** Sets Aurora's id on Windows; says whether it did. */
export function applyAppUserModelId(
    target: AppUserModelIdTarget,
    platform: NodeJS.Platform = process.platform
): boolean {
    if (platform !== 'win32') {
        return false;
    }
    target.setAppUserModelId(AURORA_APP_USER_MODEL_ID);
    return true;
}
