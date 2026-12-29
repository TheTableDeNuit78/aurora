import type {
    FirebaseBackupFileRestore,
    FirebaseBackupStatus,
} from '@iptvnator/shared/interfaces';

/*
 * The Firebase card's words (3R-FIREBASE). Out of the card's file since
 * 3R-FIREBASE-COMPTE-ENVOI-AUTO-F1 (max-lines).
 */

const BASE = 'SETTINGS.FIREBASE_BACKUP.';

/** The card's state in words; `null`: not known yet. */
export function stateKeyOf(status: FirebaseBackupStatus | null): string | null {
    if (status === null) return null;
    if (status.state === 'needs-sign-in') return `${BASE}STATE_NEEDS_SIGN_IN`;
    if (status.state === 'needs-backup-key') return `${BASE}STATE_NEEDS_KEY`;
    if (status.lastError === 'offline' || status.lastError === 'timeout')
        return `${BASE}STATE_OFFLINE`;
    if (status.state === 'sending') return `${BASE}STATE_SENDING`;
    if (status.state === 'restoring') return `${BASE}STATE_RESTORING`;
    // DEFAUT-FIREBASE-A-JOUR-APRES-REFUS-F1 (Hugo #3070): connected, but the
    // last send failed: never « À jour ». The app tries again by itself.
    if (status.state === 'ready')
        return status.lastError ? `${BASE}STATE_FAILED` : `${BASE}STATE_READY`;
    // The app's base did not open: the backup is set, not signed out.
    if (
        status.state === 'off' &&
        status.configured === true &&
        status.lastError === 'local'
    )
        return `${BASE}STATE_LOCAL`;
    return `${BASE}STATE_OFF`;
}

/**
 * Why the last send, or the start's read-back, failed while the app tries
 * again by itself; `null`: nothing failed, or the state already says it (no
 * network, a sign-in to do again).
 */
export function failedReasonKeyOf(
    status: FirebaseBackupStatus | null
): string | null {
    if (status === null) return null;
    if (status.state !== 'ready' && status.state !== 'restoring') return null;
    const error = status.lastError;
    if (!error || error === 'offline' || error === 'timeout') return null;
    if (error === 'quota') return `${BASE}ERROR_QUOTA`;
    return error === 'local' ? `${BASE}FAILED_LOCAL` : `${BASE}FAILED_SERVER`;
}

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
    // « Mot de passe oublié ? » (its box), then a sign-in cut midway.
    'forgot-no-key',
    'forgot-email',
    'forgot-no-answer',
    'forgot-not-yet',
    'password-cut',
];

/** What the card says of a command's error code; `null`: no error. */
export function errorKeyOf(code: string | null): string | null {
    if (code === null) return null;
    const name = KNOWN_ERRORS.indexOf(code) >= 0 ? code : 'unknown';
    return `${BASE}ERROR_${name.toUpperCase().replace(/-/g, '_')}`;
}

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
