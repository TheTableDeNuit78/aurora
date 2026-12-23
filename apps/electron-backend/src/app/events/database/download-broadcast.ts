import type { BrowserWindow } from 'electron';

let mainWindow: BrowserWindow | null = null;

export function setMainWindow(win: BrowserWindow): void {
    mainWindow = win;
}

const listeners = new Set<() => void>();

/** Told at each change too, in this process: the taskbar icon (idea 197). */
export function onDownloadUpdate(listener: () => void): void {
    listeners.add(listener);
}

export function broadcastDownloadUpdate(): void {
    for (const listener of listeners) listener();
    if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('DOWNLOADS_UPDATE_EVENT');
    }
}
