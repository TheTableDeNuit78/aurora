import type { FirebaseBackupFileRestore } from '@iptvnator/shared/interfaces';

/*
 * The Firebase card's words (3R-FIREBASE). Out of the card's file since
 * 3R-FIREBASE-COMPTE-ENVOI-AUTO-F1 (max-lines).
 */

/** The error codes the card names; any other reads as « unknown ». */
export const KNOWN_ERRORS = [
    'missing-fields',
    'wrong-credentials',
    'email-exists',
    'weak-password',
    'too-many-attempts',
    'not-configured',
    'sign-in-disabled',
    'offline',
    'timeout',
    'unreadable',
    'bad-params',
    'no-secure-storage',
    'busy',
    'denied',
    'quota',
    'server',
    'signed-out',
    'not-ready',
    'sending',
    'restoring',
    'needs-sign-in',
    'needs-backup-key',
    // « Changer le mot de passe » (the box and asChangeAnswer).
    'same-password',
    'password-mismatch',
    'password-half',
    'password-wrong-credentials',
    'password-unreadable',
    'password-offline',
    'password-timeout',
];

/** « Envoi annulé » (3R-FIREBASE-ANNULER-ENVOI-F5). */
export const CANCELLED_KEY = 'SETTINGS.FIREBASE_BACKUP.SEND_CANCELLED';

/**
 * 3R-FIREBASE-COMPTE-ENVOI-AUTO-F1: why a restored backup file left this PC
 * still not connected — its file had no connection (`undefined`), a broken
 * one, or it could not be written here. `restored` and `kept` say nothing:
 * the status pushed shows the account.
 */
export function importNoteKeyOf(
    firebase: FirebaseBackupFileRestore | undefined
): string | null {
    if (firebase === undefined)
        return 'SETTINGS.FIREBASE_BACKUP.IMPORT_NO_CONNECTION';
    if (firebase === 'invalid')
        return 'SETTINGS.FIREBASE_BACKUP.IMPORT_INVALID';
    if (firebase === 'failed')
        return 'SETTINGS.FIREBASE_BACKUP.IMPORT_WRITE_FAILED';
    return null;
}
