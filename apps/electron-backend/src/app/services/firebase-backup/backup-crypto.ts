/**
 * The encryption of Hugo's provider accounts before they leave for Firebase
 * (3R-FIREBASE; his choice b of 30 Nov 2026 at 19:53: only the accounts —
 * address, user name, password — are sealed; favourites, history, positions
 * and settings travel in clear inside his private branch of the database).
 *
 * - AES-256-GCM, a fresh random 12-byte iv for every seal, a 16-byte tag.
 *   The element's place in the database is bound as additional data: a
 *   sealed account moved elsewhere in the tree no longer opens.
 * - The key comes from his Firebase password by scrypt, with a random
 *   16-byte salt kept beside the backup. The settings read back from a
 *   backup are bounded before any work: a damaged backup cannot make scrypt
 *   run for minutes or take gigabytes.
 * - scrypt runs in a worker thread. Under Electron (BoringSSL),
 *   `crypto.scrypt` checks its settings by doing the whole computation on
 *   the calling thread: the old Aurora measured its main process held 210 to
 *   234 ms that way (N = 2^17), against 0.8 to 1.8 ms with a worker.
 * - Once derived, the key is kept on the PC by Windows (`safeStorage`, as
 *   `source-server-config.ts` keeps its token), never written in clear: when
 *   the OS cannot really encrypt, the caller asks for the password again.
 */
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { Worker } from 'node:worker_threads';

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
    readonly data: string;
}

/** Electron's `safeStorage`, or a stand-in in the essays. */
export interface SecretBox {
    isEncryptionAvailable(): boolean;
    encryptString(text: string): Buffer;
    decryptString(data: Buffer): string;
    /** Linux only in Electron; absent on Windows. */
    getSelectedStorageBackend?(): string;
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

const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const SALT_BYTES = 16;
/** 32 MiB, about 50 ms: once per sign-in, the key is then kept by the OS. */
const DEFAULT_N = 32768;
const MIN_N = 16384;
const MAX_N = 1048576;
/** scrypt takes about 128 · N · r bytes; more is no backup of ours. */
const MAX_SCRYPT_MEMORY = 256 * 1024 * 1024;
const AAD_PREFIX = 'aurora-backup-v1:';
const KEY_CHECK_PLACE = 'key-check';
const KEY_CHECK_TEXT = 'aurora-backup-key-check-v1';
const BASE64 =
    /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

/**
 * The worker's whole program: scrypt on its own thread, the key handed back
 * in a buffer of its own (never a slice of the worker's buffer pool).
 */
const SCRYPT_PROGRAM = [
    "const { parentPort, workerData: job } = require('node:worker_threads');",
    "const { scryptSync } = require('node:crypto');",
    'const key = scryptSync(job.password, job.salt, job.length, job.options);',
    'const out = new Uint8Array(key.length);',
    'out.set(key);',
    'parentPort.postMessage(out, [out.buffer]);',
].join('\n');

interface ScryptSettings {
    readonly N: number;
    readonly r: number;
    readonly p: number;
    readonly maxmem: number;
}

/** A new random salt with today's settings, for a new backup. */
export function newKeyParams(): BackupKeyParams {
    return {
        v: 1,
        salt: randomBytes(SALT_BYTES).toString('base64'),
        n: DEFAULT_N,
        r: 8,
        p: 1,
    };
}

/**
 * The 32-byte key of `password` under `params`, derived off the main thread.
 * `BackupCryptoError('bad-params')` before any work when the settings are
 * not ones this app could have written.
 */
export async function deriveBackupKey(
    password: string,
    params: BackupKeyParams
): Promise<Buffer> {
    if (typeof password !== 'string')
        throw new TypeError('the password must be a string');
    const salt = checkedSalt(params);
    const { n, r, p } = params;
    return scryptInWorker(password, salt, {
        N: n,
        r,
        p,
        // What OpenSSL and BoringSSL both ask for, plus a margin.
        maxmem: 128 * r * (n + p + 2) + 1024 * 1024,
    });
}

/** JSON of `value`, sealed for this `place` of the database. */
export function seal(value: unknown, key: Buffer, place: string): SealedValue {
    assertKey(key);
    const text = JSON.stringify(value) as string | undefined;
    if (text === undefined) throw new TypeError('this value cannot be sealed');
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv('aes-256-gcm', key, iv, {
        authTagLength: TAG_BYTES,
    });
    cipher.setAAD(additionalData(place));
    const data = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
    return {
        v: 1,
        iv: iv.toString('base64'),
        tag: cipher.getAuthTag().toString('base64'),
        data: data.toString('base64'),
    };
}

/**
 * The value `seal` sealed at this `place` with this key. Anything else — a
 * wrong key, another place, a changed byte, a wrong shape — is
 * `BackupCryptoError('unreadable')`.
 */
export function openSealed<T = unknown>(
    sealed: unknown,
    key: Buffer,
    place: string
): T {
    try {
        const value = (sealed ?? {}) as Partial<
            Record<keyof SealedValue, unknown>
        >;
        const iv = decodeBase64(value.iv, IV_BYTES);
        const tag = decodeBase64(value.tag, TAG_BYTES);
        const data = decodeBase64(value.data);
        if (value.v !== 1 || !iv || !tag || !data)
            throw new Error('not a sealed value');
        const decipher = createDecipheriv('aes-256-gcm', key, iv, {
            authTagLength: TAG_BYTES,
        });
        decipher.setAAD(additionalData(place));
        decipher.setAuthTag(tag);
        const text = Buffer.concat([
            decipher.update(data),
            decipher.final(),
        ]).toString('utf8');
        return JSON.parse(text) as T;
    } catch {
        throw new BackupCryptoError('unreadable');
    }
}

/** Stored beside the backup: tells a right password from a wrong one. */
export function keyCheck(key: Buffer): SealedValue {
    return seal(KEY_CHECK_TEXT, key, KEY_CHECK_PLACE);
}

export function isRightKey(check: unknown, key: Buffer): boolean {
    try {
        return openSealed(check, key, KEY_CHECK_PLACE) === KEY_CHECK_TEXT;
    } catch {
        return false;
    }
}

/**
 * The key locked by the OS, in base64 — or `null` when the OS cannot really
 * encrypt (no encryption, Linux's `basic_text`, an error, or a box that
 * hands the key back readable): the key is never written in clear.
 */
export function lockKey(key: Buffer, box: SecretBox): string | null {
    assertKey(key);
    const text = key.toString('base64');
    try {
        if (!box.isEncryptionAvailable()) return null;
        if (box.getSelectedStorageBackend?.() === 'basic_text') return null;
        const locked = Buffer.from(box.encryptString(text));
        const readable = locked.includes(text) || locked.includes(key);
        return locked.length === 0 || readable
            ? null
            : locked.toString('base64');
    } catch {
        return null;
    }
}

/** The key `lockKey` locked; `null` when it cannot be read. Never throws. */
export function unlockKey(locked: string, box: SecretBox): Buffer | null {
    try {
        const data = decodeBase64(locked);
        if (!data || data.length === 0) return null;
        return decodeBase64(box.decryptString(data), KEY_BYTES);
    } catch {
        return null;
    }
}

/** The salt of settings this app could have written, else `bad-params`. */
function checkedSalt(params: unknown): Buffer {
    const value = (params ?? {}) as Partial<
        Record<keyof BackupKeyParams, unknown>
    >;
    const { v, n, r, p } = value;
    const salt = decodeBase64(value.salt, SALT_BYTES);
    if (
        v !== 1 ||
        !salt ||
        !isIntegerIn(n, MIN_N, MAX_N) ||
        (n & (n - 1)) !== 0 ||
        !isIntegerIn(r, 8, 16) ||
        !isIntegerIn(p, 1, 4) ||
        128 * n * r > MAX_SCRYPT_MEMORY
    )
        throw new BackupCryptoError('bad-params');
    return salt;
}

function scryptInWorker(
    password: string,
    salt: Buffer,
    options: ScryptSettings
): Promise<Buffer> {
    return new Promise((resolve, reject) => {
        const worker = new Worker(SCRYPT_PROGRAM, {
            eval: true,
            workerData: { password, salt, length: KEY_BYTES, options },
        });
        worker.once('message', (bytes: Uint8Array) => {
            const key = Buffer.from(
                bytes.buffer,
                bytes.byteOffset,
                bytes.byteLength
            );
            if (key.length === KEY_BYTES) resolve(key);
            else reject(new Error('the key derivation gave a wrong length'));
        });
        worker.once('error', reject);
        // Gone without a key; once the key came, this changes nothing.
        worker.once('exit', (code) =>
            reject(new Error(`the key derivation stopped (exit ${code})`))
        );
    });
}

function additionalData(place: string): Buffer {
    if (typeof place !== 'string') throw new TypeError('place is a string');
    return Buffer.from(`${AAD_PREFIX}${place}`, 'utf8');
}

function assertKey(key: Buffer): void {
    if (!Buffer.isBuffer(key) || key.length !== KEY_BYTES)
        throw new TypeError('a backup key is 32 bytes');
}

/** Strict base64 (canonical, nothing skipped), of `length` bytes if given. */
function decodeBase64(text: unknown, length?: number): Buffer | null {
    if (typeof text !== 'string' || !BASE64.test(text)) return null;
    const bytes = Buffer.from(text, 'base64');
    if (bytes.toString('base64') !== text) return null;
    return length === undefined || bytes.length === length ? bytes : null;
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
