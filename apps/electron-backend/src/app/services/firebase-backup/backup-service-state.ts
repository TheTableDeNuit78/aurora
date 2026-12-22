/**
 * What Settings → Backup is told (an error's code, the state while no
 * engine runs yet) and the bounded wait of « Restaurer »
 * (`backup-service.ts`). Pure: no Electron, no I/O.
 */
import type { FirebaseBackupState } from '@iptvnator/shared/interfaces';
import type { BackupSettings } from './backup-config';
import { BackupCryptoError } from './backup-crypto';
import { FirebaseBackupError } from './firebase-rest-client';

export function trimmed(value: unknown): string {
    return typeof value === 'string' ? value.trim() : '';
}

/** The error's code for the page; never its message (it may hold a token). */
export function codeOf(error: unknown): string {
    if (error instanceof FirebaseBackupError) return error.code;
    if (error instanceof BackupCryptoError) return error.code;
    return 'local';
}

/** What is known of the backup without its secrets. */
export interface BackupKnown {
    readonly settings: BackupSettings | null;
    readonly signedIn: boolean;
    readonly hasKey: boolean;
}

/**
 * The most « Restaurer » waits for its read-back before it answers, and
 * the age past which a read-back under way is taken as stuck (the next
 * « Restaurer » starts it over). 15 s: one request's own limit
 * (`firebase-rest-client.ts`, `DEFAULT_TIMEOUT_MS`) — a read-back's
 * usual end, or its first error (« offline », « timeout »), comes within
 * it as the answer; a longer one (many branches, or a base that does not
 * open) goes on, shown by the states pushed to the card
 * (3R-FIREBASE-RESTAURER-OCCUPE: never an endless « occupé »).
 */
export const BACKUP_RESTORE_ANSWER_LIMIT_MS = 15_000;

/**
 * The state while no engine runs: what is missing, else the read-back to
 * come — never « off » for a backup set on this PC (Hugo, 6 Dec 2026:
 * « Pas connecté » over « Connecté : <e-mail> » at each start,
 * 3R-FIREBASE-PAS-CONNECTE-AU-DEMARRAGE). `halted`: the service stopped
 * for good, or its engine could not start (the base did not open).
 */
export function idleStateOf(
    known: BackupKnown,
    halted: boolean
): FirebaseBackupState {
    if (known.settings === null) return 'off';
    if (!known.signedIn) return 'needs-sign-in';
    if (!known.hasKey) return 'needs-backup-key';
    return halted ? 'off' : 'restoring';
}

/**
 * What « Envoyer maintenant » says of a send's error. 3R-FIREBASE-MDP-
 * CHANGE-ENVOYE-F5: the key no longer the backup's (`unreadable`, the
 * password changed on another PC) is « Retape ton mot de passe », never
 * « Ce mot de passe n'ouvre pas la sauvegarde » — nothing was typed.
 */
export function sendErrorOf<T extends string | null>(
    code: T
): T | 'needs-backup-key' {
    return code === 'unreadable' ? 'needs-backup-key' : code;
}

/** Why an action needing the engine cannot run now. */
export function notReadyCodeOf(known: BackupKnown): string {
    if (known.settings === null) return 'not-configured';
    if (!known.signedIn) return 'needs-sign-in';
    if (!known.hasKey) return 'needs-backup-key';
    return 'not-ready';
}

/**
 * `true` once `work` settled within `ms`, `false` at the limit (the work
 * goes on). Never rejects; its timer never holds the app open.
 */
export function settlesWithin(
    work: Promise<unknown>,
    ms: number
): Promise<boolean> {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const limit = new Promise<boolean>((resolve) => {
        timer = setTimeout(() => resolve(false), ms);
        (timer as { unref?: () => void }).unref?.();
    });
    const settled = work.then(
        () => true,
        () => true
    );
    return Promise.race([settled, limit]).then((done) => {
        if (timer !== null) clearTimeout(timer);
        return done;
    });
}
