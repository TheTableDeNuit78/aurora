import type {
    FirebaseBackupPasswordBridge,
    FirebaseBackupPasswordChange,
} from '@iptvnator/shared/interfaces';
import { FIREBASE_BACKUP_CHANGE_PASSWORD } from '@iptvnator/shared/interfaces/ipc-commands';
import { ipcRenderer } from 'electron';

/**
 * 3R-FIREBASE-CHANGER-MDP: « Changer le mot de passe » of Settings → Backup,
 * spread into the bridge (`main.preload.ts`). Both passwords go to the main
 * process; the answer never holds either.
 */
export const firebaseBackupPasswordPorts: Required<FirebaseBackupPasswordBridge> =
    {
        firebaseBackupChangePassword: (input: FirebaseBackupPasswordChange) =>
            ipcRenderer.invoke(FIREBASE_BACKUP_CHANGE_PASSWORD, input),
    };
