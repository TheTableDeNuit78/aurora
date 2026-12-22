/**
 * The Firebase backup's settings on this PC: the project (web API key and
 * database address), Hugo's e-mail and this PC's id in plain JSON; the
 * session (its tokens) and the backup key only sealed by Windows
 * (`safeStorage`, injected as a `SecretBox`), like `source-server-config.ts`.
 *
 * Reading never throws: a missing, broken or incomplete file is « not
 * configured »; a secret Windows no longer opens (another Windows session)
 * is read as absent, the rest kept. Writing is atomic (a temporary file
 * beside it, then a rename): a hard stop never leaves half a file.
 */
import { randomUUID } from 'node:crypto';
import { readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { lockKey, unlockKey } from './backup-crypto';
import type { SecretBox } from './backup-crypto';
import type { FirebaseSession } from './firebase-rest-client';

export interface BackupSettings {
    /** The project's web API key. */
    readonly apiKey: string;
    /** The Realtime Database address. */
    readonly databaseUrl: string;
    /** Hugo's Firebase e-mail. */
    readonly email: string;
    /** This PC, written as `by` beside each value it sends. */
    readonly deviceId: string;
}

export interface BackupConfig {
    /** `null`: not configured (missing, broken or incomplete file). */
    readonly settings: BackupSettings | null;
    /** `null`: never signed in, or Windows cannot open it any more. */
    readonly session: FirebaseSession | null;
    /** The 32-byte backup key; `null` like the session. */
    readonly key: Buffer | null;
}

/**
 * `saved`: written, secrets included; `no-secure-storage`: written without
 * the secrets (Windows cannot seal them, they are never kept in clear);
 * `failed`: nothing changed on the disk.
 */
export type BackupConfigWrite = 'saved' | 'no-secure-storage' | 'failed';

export interface BackupConfigStoreOptions {
    /** The JSON file, in the app's own data folder (never the old Aurora's). */
    readonly filePath: string;
    readonly box: SecretBox;
}

interface StoredConfig {
    readonly apiKey: string;
    readonly databaseUrl: string;
    readonly email: string;
    readonly deviceId: string;
    /** `SecretBox`-sealed JSON of the session, in base64. */
    readonly session?: string;
    /** `lockKey` of the backup key. */
    readonly key?: string;
}

const NOT_CONFIGURED: BackupConfig = {
    settings: null,
    session: null,
    key: null,
};

/** The old Aurora's data folder: the app never writes there. */
function isOldAuroraFolder(filePath: string): boolean {
    const normalized = filePath.replace(/\\/g, '/').toLowerCase();
    return normalized.includes('/appdata/roaming/aurora/');
}

function nonEmpty(value: unknown): value is string {
    return typeof value === 'string' && value.length > 0;
}

function canSeal(box: SecretBox): boolean {
    try {
        return (
            box.isEncryptionAvailable() &&
            box.getSelectedStorageBackend?.() !== 'basic_text'
        );
    } catch {
        return false;
    }
}

function sealSession(
    session: FirebaseSession,
    box: SecretBox
): string | null {
    if (!canSeal(box)) return null;
    try {
        return box.encryptString(JSON.stringify(session)).toString('base64');
    } catch {
        return null;
    }
}

function isSession(value: unknown): value is FirebaseSession {
    if (typeof value !== 'object' || value === null) return false;
    const session = value as Record<string, unknown>;
    return (
        nonEmpty(session['uid']) &&
        typeof session['email'] === 'string' &&
        nonEmpty(session['idToken']) &&
        nonEmpty(session['refreshToken']) &&
        typeof session['expiresAt'] === 'number' &&
        Number.isFinite(session['expiresAt'])
    );
}

function openSession(sealed: unknown, box: SecretBox): FirebaseSession | null {
    if (!nonEmpty(sealed)) return null;
    try {
        const text = box.decryptString(Buffer.from(sealed, 'base64'));
        const session: unknown = JSON.parse(text);
        return isSession(session) ? session : null;
    } catch {
        return null;
    }
}

function openKey(locked: unknown, box: SecretBox): Buffer | null {
    if (!nonEmpty(locked)) return null;
    try {
        const key = unlockKey(locked, box);
        return key !== null && key.length === 32 ? key : null;
    } catch {
        return null;
    }
}

function settingsOf(value: unknown): BackupSettings | null {
    if (typeof value !== 'object' || value === null) return null;
    const stored = value as Record<string, unknown>;
    const { apiKey, databaseUrl, email, deviceId } = stored;
    if (
        !nonEmpty(apiKey) ||
        !nonEmpty(databaseUrl) ||
        !nonEmpty(email) ||
        !nonEmpty(deviceId)
    )
        return null;
    return { apiKey, databaseUrl, email, deviceId };
}

export class BackupConfigStore {
    private readonly filePath: string;
    private readonly box: SecretBox;

    constructor(options: BackupConfigStoreOptions) {
        this.filePath = options.filePath;
        this.box = options.box;
    }

    /** Never throws; « not configured » when anything is missing. */
    read(): BackupConfig {
        if (isOldAuroraFolder(this.filePath)) return NOT_CONFIGURED;
        let parsed: unknown;
        try {
            parsed = JSON.parse(readFileSync(this.filePath, 'utf8'));
        } catch {
            return NOT_CONFIGURED;
        }
        const settings = settingsOf(parsed);
        if (settings === null) return NOT_CONFIGURED;
        const stored = parsed as Record<string, unknown>;
        return {
            settings,
            session: openSession(stored['session'], this.box),
            key: openKey(stored['key'], this.box),
        };
    }

    /** The whole configuration; never throws. */
    write(config: BackupConfig): BackupConfigWrite {
        if (config.settings === null) return this.clear() ? 'saved' : 'failed';
        const settings = settingsOf(config.settings);
        if (settings === null) return 'failed';
        let sealedSession: string | null = null;
        let lockedKey: string | null = null;
        let secretsKept = true;
        if (config.session !== null) {
            sealedSession = sealSession(config.session, this.box);
            if (sealedSession === null) secretsKept = false;
        }
        if (config.key !== null) {
            try {
                lockedKey = lockKey(config.key, this.box);
            } catch {
                lockedKey = null;
            }
            if (lockedKey === null) secretsKept = false;
        }
        const stored: StoredConfig = {
            ...settings,
            ...(sealedSession === null ? {} : { session: sealedSession }),
            ...(lockedKey === null ? {} : { key: lockedKey }),
        };
        if (!this.writeFile(stored)) return 'failed';
        return secretsKept ? 'saved' : 'no-secure-storage';
    }

    /** A renewed session, the rest kept as read; never throws. */
    saveSession(session: FirebaseSession | null): BackupConfigWrite {
        const current = this.read();
        if (current.settings === null) return 'failed';
        return this.write({ ...current, session });
    }

    /** Forgets everything (the file removed); `false` if it stays. */
    clear(): boolean {
        if (isOldAuroraFolder(this.filePath)) return false;
        try {
            unlinkSync(this.filePath);
            return true;
        } catch (error) {
            return (error as NodeJS.ErrnoException)?.code === 'ENOENT';
        }
    }

    private writeFile(stored: StoredConfig): boolean {
        if (isOldAuroraFolder(this.filePath)) return false;
        const temporary = `${this.filePath}.${randomUUID()}.tmp`;
        try {
            writeFileSync(temporary, JSON.stringify(stored), {
                mode: 0o600,
                flag: 'wx',
                flush: true,
            });
            renameSync(temporary, this.filePath);
            return true;
        } catch {
            try {
                unlinkSync(temporary);
            } catch {
                // Already gone, or never written.
            }
            return false;
        }
    }
}
