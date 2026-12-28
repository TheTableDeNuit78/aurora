/**
 * The shape of what Hugo's backup keeps sealed in Firebase, and of the key
 * that opens it: one text for the PC, which seals and opens
 * (`backup-crypto.ts`, electron-backend), and for the app of the phone, which
 * only opens (`phone/phone-crypto.ts`). No cipher here, no Node, no page:
 * each side brings its own, both read the same bounds.
 */

export interface BackupKeyParams {
    readonly v: 1;
    /** 16 random bytes, base64. */
    readonly salt: string;
    readonly n: number;
    readonly r: number;
    readonly p: number;
}

/** A sealed value as it is stored, each part in base64. */
export interface SealedValue {
    readonly v: 1;
    readonly iv: string;
    readonly tag: string;
    /** In parts past `SEAL_PART_CHARS` (3R-FIREBASE-M3U-TROP-GROSSE-F4). */
    readonly data: string | readonly string[];
    /**
     * Deflated before it was sealed (raw deflate). Not bound to the tag: taken
     * off, the opened bytes are no JSON; set on a value not deflated, they do
     * not inflate — either way `unreadable`.
     */
    readonly z?: 1;
}

export type BackupCryptoErrorCode = 'unreadable' | 'bad-params';

export class BackupCryptoError extends Error {
    readonly code: BackupCryptoErrorCode;

    constructor(code: BackupCryptoErrorCode) {
        super(`Backup encryption: ${code}`);
        this.name = 'BackupCryptoError';
        this.code = code;
    }
}

export const BACKUP_KEY_BYTES = 32;
export const BACKUP_IV_BYTES = 12;
export const BACKUP_TAG_BYTES = 16;
export const BACKUP_SALT_BYTES = 16;

const MIN_N = 16384;
const MAX_N = 1048576;
/** scrypt takes about 128 · N · r bytes; more is no backup of ours. */
const MAX_SCRYPT_MEMORY = 256 * 1024 * 1024;

/** What a deflated value may open to, at most: a damaged backup never takes the memory. */
export const BACKUP_MAX_OPENED_BYTES = 512 * 1024 * 1024;

/** The branch of the key's salt and check under `users/<uid>`. */
export const BACKUP_KEY_BRANCH = 'backupKey';
export const BACKUP_KEY_CHECK_PLACE = 'key-check';
export const BACKUP_KEY_CHECK_TEXT = 'aurora-backup-key-check-v1';

const AAD_PREFIX = 'aurora-backup-v1:';

/** The text bound to a sealed value: moved to another place, it no longer opens. */
export function sealedPlaceText(place: string): string {
    if (typeof place !== 'string') throw new TypeError('place is a string');
    return `${AAD_PREFIX}${place}`;
}

/**
 * The settings of a key this app could have written, else `bad-params`,
 * before any work: a damaged backup cannot make scrypt run for minutes or
 * take gigabytes. The salt is a text here: each side decodes it.
 */
export function checkedKeyParams(params: unknown): BackupKeyParams {
    const value = (params ?? {}) as Partial<
        Record<keyof BackupKeyParams, unknown>
    >;
    const { v, salt, n, r, p } = value;
    if (
        v !== 1 ||
        typeof salt !== 'string' ||
        !isIntegerIn(n, MIN_N, MAX_N) ||
        (n & (n - 1)) !== 0 ||
        !isIntegerIn(r, 8, 16) ||
        !isIntegerIn(p, 1, 4) ||
        128 * n * r > MAX_SCRYPT_MEMORY
    )
        throw new BackupCryptoError('bad-params');
    return { v, salt, n, r, p };
}

/**
 * The parts joined back: one string, an array of strings, or the object of
 * indexes « 0 », « 1 »… Firebase may give back for an array; else `null`.
 */
export function joinedParts(data: unknown): string | null {
    if (typeof data === 'string') return data;
    if (typeof data !== 'object' || data === null) return null;
    const parts = Array.isArray(data)
        ? (data as unknown[])
        : Object.keys(data).map(
              (_, i) => Reflect.get(data, String(i)) as unknown
          );
    if (parts.length === 0 || !parts.every((p) => typeof p === 'string'))
        return null;
    return parts.join('');
}

export interface StoredBackupKey {
    readonly params: BackupKeyParams;
    /** `undefined`: never written (an old or half backup). */
    readonly check: unknown;
}

/** `users/<uid>/backupKey` as read; `null`: no backup there yet. */
export function storedKeyOf(value: unknown): StoredBackupKey | null {
    if (typeof value !== 'object' || value === null) return null;
    const stored = value as Record<string, unknown>;
    const params = stored['params'];
    if (typeof params !== 'object' || params === null) return null;
    const check = stored['check'];
    return {
        params: params as BackupKeyParams,
        check: check === null ? undefined : check,
    };
}

function isIntegerIn(
    value: unknown,
    min: number,
    max: number
): value is number {
    return (
        typeof value === 'number' &&
        Number.isInteger(value) &&
        value >= min &&
        value <= max
    );
}
