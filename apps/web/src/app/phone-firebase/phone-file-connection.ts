/**
 * The phone's Firebase connection in its backup file (the mobile app, 4.2 and
 * 4.36), in the shape of the PC's (`backup-connection-file.ts`): a new phone
 * is connected with nothing to type. The session and the backup's key are in
 * clear there; never the password, which the app does not keep.
 */
import type { FirebaseBackupFileConnection } from '@iptvnator/shared/interfaces';
import { connectionOf } from './phone-vault';

/** 32 bytes, in base64. */
const BACKUP_KEY = /^[A-Za-z0-9+/]{43}=$/;

const filled = (value: unknown): value is string =>
    typeof value === 'string' && value !== '';

/** The file may hold anything: one part missing or wrong, nothing is taken. */
export function connectionOfFile(
    value: unknown
): FirebaseBackupFileConnection | null {
    const connection = connectionOf(value);
    if (connection === null || !BACKUP_KEY.test(connection.key)) return null;
    const { apiKey, databaseUrl, email } = value as Partial<
        Record<keyof FirebaseBackupFileConnection, unknown>
    >;
    if (!filled(apiKey) || !filled(databaseUrl) || !filled(email)) return null;
    const { uid, idToken, refreshToken } = connection.session;
    if (![uid, idToken, refreshToken].every(filled)) return null;
    return { apiKey, databaseUrl, email, ...connection };
}
