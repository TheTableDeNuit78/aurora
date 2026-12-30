import type { FirebaseBackupAnswer } from './electron-api.interface';

/**
 * 3R-FIREBASE-CHANGER-MDP: « Changer le mot de passe » of the Firebase
 * backup. Both passwords stay in the main process; the answer never holds
 * either.
 */
export interface FirebaseBackupPasswordChange {
    oldPassword: string;
    newPassword: string;
}

/** The bridge's part for it (`ElectronBridgeApi` extends it). */
export interface FirebaseBackupPasswordBridge {
    firebaseBackupChangePassword?: (
        input: FirebaseBackupPasswordChange
    ) => Promise<FirebaseBackupAnswer>;
    /**
     * « Mot de passe oublié ? »: Firebase's e-mail, to the address of this
     * PC's backup. The password chosen there then goes through
     * `firebaseBackupConnect`.
     */
    firebaseBackupForgotPassword?: () => Promise<FirebaseBackupAnswer>;
}
