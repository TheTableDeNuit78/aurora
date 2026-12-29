/**
 * « Mot de passe oublié ? » of the Firebase backup (Hugo, 29 Dec 2026 at
 * 15:47: « ajoute un bouton mdp oublie […] que les trucs firebase ect
 * remarche »): a new password without the old one, on the same account.
 *
 * The password also seals the backup: reset at Firebase alone, it would open
 * the account and nothing in it. But this PC keeps the key drawn from the old
 * one, even once its session is dead, until « Se déconnecter ». So: (1)
 * Firebase's e-mail, asked for only by a PC whose key opens the backup; (2)
 * the new password, chosen on Firebase's page, typed here: everything is
 * opened with the kept key and sealed again, in one write
 * (`changeBackupPassword`). The other PCs and the phone ask for the new one,
 * as after « Changer le mot de passe ».
 *
 * (2) is the sign-in itself: nothing to remember between the two steps, the
 * app may close, and a change cut anywhere is finished by the same password
 * typed again.
 */
import type {
    FirebaseBackupAnswer,
    FirebaseBackupSignIn,
} from '@iptvnator/shared/interfaces';
import { isRightKey } from './backup-crypto';
import { BACKUP_KEY_BRANCH, storedKeyOf } from './backup-key';
import {
    canChangePassword,
    FirebaseBackupServiceWithPasswordChange,
} from './backup-password-change';
import type { BackupServiceClient } from './backup-service';
import { codeOf, trimmed } from './backup-service-state';
import type { FirebaseSession } from './firebase-rest-client';

/**
 * Whether the key this PC kept is the backup's. A dead session cannot say:
 * yes then — the password may be reset already, the e-mail asked for again —,
 * and (2) tests the key before it writes. Any other failure is thrown: not
 * known, no e-mail.
 */
async function opensBackup(
    client: BackupServiceClient,
    session: FirebaseSession | null,
    key: Buffer
): Promise<boolean> {
    if (session === null) return true;
    let value: unknown;
    try {
        const path = ['users', session.uid, BACKUP_KEY_BRANCH];
        value = (await client.read(session, path)).value;
    } catch (error) {
        if (codeOf(error) === 'signed-out') return true;
        throw error;
    }
    const check = storedKeyOf(value)?.check;
    return check !== undefined && isRightKey(check, key);
}

/** The app's backup service, with « Mot de passe oublié ? ». */
export class FirebaseBackupServiceWithForgottenPassword extends FirebaseBackupServiceWithPasswordChange {
    /**
     * (1) Firebase's e-mail, to the address of this PC's backup.
     * `needs-backup-key`, `unreadable`: this PC could not seal the backup
     * again, so nothing is sent.
     */
    async forgotPassword(): Promise<FirebaseBackupAnswer> {
        if (this.busy !== null || this.stopped)
            return this.answer(this.busyCode());
        const { settings, session, key } = this.deps.store.read();
        if (settings === null) return this.answer('not-configured');
        if (key === null) return this.answer('needs-backup-key');
        this.busy = 'password';
        try {
            const client = this.deps.createClient({
                apiKey: settings.apiKey,
                databaseUrl: settings.databaseUrl,
            });
            if (client.sendPasswordReset === undefined)
                return this.answer('not-configured');
            if (!(await opensBackup(client, session, key)))
                return this.answer('unreadable');
            await client.sendPasswordReset(settings.email);
            return this.answer(null);
        } catch (error) {
            const code = codeOf(error);
            if (code === 'local')
                this.deps.log?.(
                    'the password e-mail could not be asked for on this PC',
                    error
                );
            return this.answer(code);
        } finally {
            this.busy = null;
        }
    }

    /**
     * (2) A password that opens the account and not the backup: reset since.
     * Everything is sealed again with it when the key this PC kept is still
     * the backup's (tested against Firebase's check before any write).
     */
    override async connect(
        input: FirebaseBackupSignIn
    ): Promise<FirebaseBackupAnswer> {
        const answer = await super.connect(input);
        if (answer.error !== 'unreadable') return answer;
        if (this.busy !== null || this.stopped) return answer;
        const { settings, key } = this.deps.store.read();
        if (settings === null || key === null) return answer;
        const apiKey = trimmed(input.apiKey);
        const databaseUrl = trimmed(input.databaseUrl);
        const email = trimmed(input.email);
        const client = this.deps.createClient({ apiKey, databaseUrl });
        if (!canChangePassword(client)) return answer;
        const { deviceId } = settings;
        const changed = await this.runChange(
            { apiKey, databaseUrl, email, deviceId },
            {
                client,
                email,
                oldPassword: '',
                newPassword: input.password,
                keptKey: key,
                deriveKey: this.deps.deriveKey,
                newParams: this.deps.newParams,
                log: this.deps.log,
            }
        );
        // Cut midway: only the new password is typed again, never two.
        return changed.error === 'password-half'
            ? { ...changed, error: 'password-cut' }
            : changed;
    }
}
