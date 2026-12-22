/**
 * 3R-SAUVEGARDE-FICHIER-FIREBASE (C384 b; Hugo, 7 Dec 2026 at 16:44: « Pas
 * de mot de passe sur le fichier. Je m'en fous. Juste qu'il exporte aussi le
 * mot de passe »): the Firebase connection the backup file carries, for a
 * new PC to be connected with nothing to type — the session and the backup
 * key in clear. Never the password: the app never keeps it, and the session
 * plus the key do all it does.
 */
export interface FirebaseBackupFileConnection {
    apiKey: string;
    databaseUrl: string;
    email: string;
    session: {
        uid: string;
        email: string;
        idToken: string;
        refreshToken: string;
        /** Epoch ms; an old one is renewed by its refresh token. */
        expiresAt: number;
    };
    /** The 32-byte backup key, in base64. */
    key: string;
}

/**
 * What a restore did with it: `restored` (this PC is now connected), `kept`
 * (this PC was already connected: its own stays), `invalid` (not a whole
 * connection), `failed` (nothing written on this PC).
 */
export type FirebaseBackupFileRestore =
    | 'restored'
    | 'kept'
    | 'invalid'
    | 'failed';

/** The bridge's part for it (`ElectronBridgeApi` extends it). */
export interface FirebaseBackupFileBridge {
    firebaseBackupExportConnection?: () => Promise<FirebaseBackupFileConnection | null>;
    firebaseBackupImportConnection?: (
        connection: unknown
    ) => Promise<FirebaseBackupFileRestore>;
}
