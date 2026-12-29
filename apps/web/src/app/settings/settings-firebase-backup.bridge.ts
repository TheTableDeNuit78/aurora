import type {
    ElectronBridgeApi,
    FirebaseBackupAnswer,
} from '@iptvnator/shared/interfaces';

/**
 * The part of the PC app's bridge the Firebase card uses (3R-FIREBASE). Out
 * of the card's file since 3R-FIREBASE-COMPTE-ENVOI-AUTO-F1 (max-lines).
 */
export type FirebaseCardBridge = Required<
    Pick<
        ElectronBridgeApi,
        | 'firebaseBackupStatus'
        | 'firebaseBackupConnect'
        | 'firebaseBackupDisconnect'
        | 'firebaseBackupSendNow'
    >
> &
    // Optional: an older main has no « Changer le mot de passe » nor « Mot
    // de passe oublié ? ».
    Pick<
        ElectronBridgeApi,
        | 'onFirebaseBackupStatus'
        | 'firebaseBackupChangePassword'
        | 'firebaseBackupForgotPassword'
    > & {
        // 3R-FIREBASE-ANNULER-ENVOI-F5: « Annuler » during the send; an
        // older main has none (the button then never shows).
        firebaseBackupCancelSend?: () => Promise<FirebaseBackupAnswer>;
        // 3R-FIREBASE-COMPTE-ENVOI-AUTO-F1: a main that takes a backup
        // file's connection; an older one has none (no offer then).
    } & Pick<ElectronBridgeApi, 'firebaseBackupImportConnection'>;

/**
 * The PC app's bridge; `null` on the phone (no `window.electron`). The
 * read-back command is not asked for: the card has no « Restaurer depuis
 * Firebase » any more, so a main without it still shows the card.
 */
export function firebaseCardBridge(): FirebaseCardBridge | null {
    const electron =
        typeof window === 'undefined' ? undefined : window.electron;
    if (
        !electron?.firebaseBackupStatus ||
        !electron.firebaseBackupConnect ||
        !electron.firebaseBackupDisconnect ||
        !electron.firebaseBackupSendNow
    )
        return null;
    return electron as FirebaseCardBridge;
}
