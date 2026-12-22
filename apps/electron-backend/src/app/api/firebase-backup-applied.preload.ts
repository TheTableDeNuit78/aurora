import type { ElectronBridgeApi } from '@iptvnator/shared/interfaces';
import { FIREBASE_BACKUP_APPLIED } from '@iptvnator/shared/interfaces/ipc-commands';
import { ipcRenderer } from 'electron';

/**
 * 3R-FIREBASE-PAGE-PREVENUE (Hugo, 7 Dec 2026, C376 C: the listening live):
 * the kinds the backup just wrote in the base (another PC's change heard
 * live, a read-back), for the page to read again what it shows; spread into
 * the bridge (`main.preload.ts`). The callback leaves with the returned stop.
 */
export const firebaseBackupAppliedPorts: Required<
    Pick<ElectronBridgeApi, 'onFirebaseBackupApplied'>
> = {
    onFirebaseBackupApplied: (callback: (kinds: string[]) => void) => {
        const handler = (_event: Electron.IpcRendererEvent, kinds: string[]) =>
            callback(kinds);
        ipcRenderer.on(FIREBASE_BACKUP_APPLIED, handler);
        return () =>
            ipcRenderer.removeListener(FIREBASE_BACKUP_APPLIED, handler);
    },
};
