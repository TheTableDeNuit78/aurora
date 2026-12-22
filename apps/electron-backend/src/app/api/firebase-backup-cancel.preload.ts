import { ipcRenderer } from 'electron';
import type { FirebaseBackupAnswer } from '@iptvnator/shared/interfaces';
import { FIREBASE_BACKUP_CANCEL_SEND } from '@iptvnator/shared/interfaces/ipc-commands';

/** The bridge's « Annuler » of a send (3R-FIREBASE-ANNULER-ENVOI-F5). */
export interface FirebaseBackupCancelBridge {
    /** The send under way stops; `not-sending`: none was. */
    firebaseBackupCancelSend?: () => Promise<FirebaseBackupAnswer>;
}

/** Spread into the bridge by `main.preload.ts`. */
export const firebaseBackupCancelPorts: Required<FirebaseBackupCancelBridge> = {
    firebaseBackupCancelSend: () =>
        ipcRenderer.invoke(FIREBASE_BACKUP_CANCEL_SEND),
};
