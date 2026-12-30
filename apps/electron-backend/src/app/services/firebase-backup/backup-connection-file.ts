/**
 * 3R-SAUVEGARDE-FICHIER-FIREBASE (C384 b; Hugo, 7 Dec 2026 at 16:44: « Pas
 * de mot de passe sur le fichier. Je m'en fous. Juste qu'il exporte aussi le
 * mot de passe »): the connection the backup file carries. On this PC the
 * session and the key are sealed by Windows and never open elsewhere; in the
 * file they are in clear, so « Reprends ta sauvegarde » on a new PC connects
 * it with nothing to type. This PC's id never leaves it: each PC keeps its
 * own (`by` beside each value it sends).
 */
import { randomUUID } from 'node:crypto';
import type {
    FirebaseBackupFileConnection,
    FirebaseBackupFileRestore,
} from '@iptvnator/shared/interfaces';
import type { BackupConfig } from './backup-config';
import { FirebaseBackupServiceWithForgottenPassword } from './backup-password-forgotten';
import type { FirebaseSession } from './firebase-rest-client';

/** The backup key's length, as `backup-config.ts` checks it. */
const KEY_BYTES = 32;

/** What a file's connection writes on this PC, its id apart. */
export interface BackupFileConnection {
    readonly apiKey: string;
    readonly databaseUrl: string;
    readonly email: string;
    readonly session: FirebaseSession;
    readonly key: Buffer;
}

function text(value: unknown): value is string {
    return typeof value === 'string' && value.length > 0;
}

function record(value: unknown): Record<string, unknown> | null {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : null;
}

/** The connection for the file; `null` when this PC is not fully connected. */
export function connectionForFile(
    config: BackupConfig
): FirebaseBackupFileConnection | null {
    const { settings, session, key } = config;
    if (settings === null || session === null || key === null) return null;
    if (key.length !== KEY_BYTES) return null;
    return {
        apiKey: settings.apiKey,
        databaseUrl: settings.databaseUrl,
        email: settings.email,
        session: {
            uid: session.uid,
            email: session.email,
            idToken: session.idToken,
            refreshToken: session.refreshToken,
            expiresAt: session.expiresAt,
        },
        key: key.toString('base64'),
    };
}

function sessionOf(value: unknown): FirebaseSession | null {
    const session = record(value);
    if (session === null) return null;
    const { uid, email, idToken, refreshToken, expiresAt } = session;
    if (!text(uid) || typeof email !== 'string') return null;
    if (!text(idToken) || !text(refreshToken)) return null;
    if (typeof expiresAt !== 'number' || !Number.isFinite(expiresAt))
        return null;
    return { uid, email, idToken, refreshToken, expiresAt };
}

function keyOf(value: unknown): Buffer | null {
    if (!text(value) || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) return null;
    const key = Buffer.from(value, 'base64');
    return key.length === KEY_BYTES ? key : null;
}

/**
 * A file's connection, checked whole: the user's file is any JSON — one part
 * missing or wrong, and nothing of it is taken.
 */
export function connectionFromFile(
    value: unknown
): BackupFileConnection | null {
    const file = record(value);
    if (file === null) return null;
    const { apiKey, databaseUrl, email } = file;
    if (!text(apiKey) || !text(databaseUrl) || !text(email)) return null;
    const session = sessionOf(file['session']);
    const key = keyOf(file['key']);
    if (session === null || key === null) return null;
    return { apiKey, databaseUrl, email, session, key };
}

/**
 * The app's backup service, with the connection of the backup file. Here
 * rather than in `backup-service.ts`, full (400 lines).
 */
export class FirebaseBackupServiceWithFile extends FirebaseBackupServiceWithForgottenPassword {
    /** This PC's connection for the file; `null` when not connected. */
    exportConnection(): FirebaseBackupFileConnection | null {
        return connectionForFile(this.deps.store.read());
    }

    /**
     * « Reprends ta sauvegarde »: the file's connection, taken only by a PC
     * not connected yet — one connected keeps its own, and one waiting for
     * its password takes it only for the same backup (never another account
     * or project behind its back). Written as a sign-in writes it, this PC's
     * id kept or made, then a new engine, whose start reads Firebase back.
     */
    importConnection(value: unknown): FirebaseBackupFileRestore {
        if (this.stopped || this.busy !== null) return 'failed';
        this.refreshKnown();
        const here = this.known;
        if (here.settings !== null && here.signedIn && here.hasKey)
            return 'kept';
        const connection = connectionFromFile(value);
        if (connection === null) return 'invalid';
        const settings = here.settings;
        if (
            settings !== null &&
            (settings.email !== connection.email ||
                settings.databaseUrl !== connection.databaseUrl)
        )
            return 'kept';
        this.stopEngine(false);
        const written = this.deps.store.write({
            settings: {
                apiKey: connection.apiKey,
                databaseUrl: connection.databaseUrl,
                email: connection.email,
                deviceId:
                    settings?.deviceId ??
                    (this.deps.newDeviceId ?? randomUUID)(),
            },
            session: connection.session,
            key: connection.key,
        });
        // As a sign-in: never the secrets in clear on this PC.
        if (written === 'no-secure-storage') this.deps.store.clear();
        if (written === 'saved') this.lastError = null;
        this.refreshKnown();
        // Pushes the new state; not connected, the card says what is missing.
        void this.start();
        return written === 'saved' ? 'restored' : 'failed';
    }
}
