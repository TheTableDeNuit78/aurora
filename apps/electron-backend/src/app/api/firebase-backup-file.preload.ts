import type { FirebaseBackupFileBridge } from '@iptvnator/shared/interfaces';
import {
    FIREBASE_BACKUP_EXPORT_CONNECTION,
    FIREBASE_BACKUP_IMPORT_CONNECTION,
} from '@iptvnator/shared/interfaces/ipc-commands';
import { ipcRenderer } from 'electron';

/**
 * 3R-SAUVEGARDE-FICHIER-FIREBASE (C384 b): the Firebase connection of the
 * backup file, spread into the bridge (`main.preload.ts`) — given to the
 * export, taken back by « Reprends ta sauvegarde ».
 */
export const firebaseBackupFilePorts: Required<FirebaseBackupFileBridge> = {
    firebaseBackupExportConnection: () =>
        ipcRenderer.invoke(FIREBASE_BACKUP_EXPORT_CONNECTION),
    firebaseBackupImportConnection: (connection: unknown) =>
        ipcRenderer.invoke(FIREBASE_BACKUP_IMPORT_CONNECTION, connection),
};
