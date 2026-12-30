/**
 * The app opens on the phone what the PC sealed in Firebase (the mobile app,
 * 4.2), and seals the lists Hugo changed here (5.1, `phone-send-lists`):
 * `backup-crypto.ts` (electron-backend), without Node. Same shape, same
 * bounds, same refusals: anything the PC would not open is
 * `BackupCryptoError('unreadable')`, before a word of it is used.
 */
import { scryptAsync } from '@noble/hashes/scrypt.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { BACKUP_HASH_PREFIX } from '../backup-tree';
import {
    BACKUP_IV_BYTES,
    BACKUP_KEY_BYTES,
    BACKUP_KEY_CHECK_PLACE,
    BACKUP_KEY_CHECK_TEXT,
    BACKUP_MAX_OPENED_BYTES,
    BACKUP_SALT_BYTES,
    BACKUP_TAG_BYTES,
    BackupCryptoError,
    checkedKeyParams,
    joinedParts,
    sealedPlaceText,
    type SealedValue,
} from '../sealed-value';

type Bytes = Uint8Array<ArrayBuffer>;

/** The 32-byte key of `password`; `bad-params` before any work. */
export async function derivePhoneKey(
    password: string,
    params: unknown
): Promise<CryptoKey> {
    const { salt, n, r, p } = checkedKeyParams(params);
    const saltBytes = decodeBase64(salt, BACKUP_SALT_BYTES);
    if (saltBytes === null) throw new BackupCryptoError('bad-params');
    const key = await scryptAsync(utf8(password), saltBytes, {
        N: n,
        r,
        p,
        dkLen: BACKUP_KEY_BYTES,
    });
    return importedKey(key as Bytes);
}

/** As text, for the phone's vault (4.3): never the password it was drawn from. */
export async function phoneKeyText(key: CryptoKey): Promise<string> {
    return encodeBase64(
        new Uint8Array(await crypto.subtle.exportKey('raw', key))
    );
}

export async function phoneKeyFrom(text: string): Promise<CryptoKey> {
    const bytes = decodeBase64(text, BACKUP_KEY_BYTES);
    if (bytes === null) throw new BackupCryptoError('unreadable');
    return importedKey(bytes);
}

function importedKey(bytes: Bytes): Promise<CryptoKey> {
    return crypto.subtle.importKey('raw', bytes, 'AES-GCM', true, [
        'encrypt',
        'decrypt',
    ]);
}

const cipherAt = (iv: Bytes, place: string): AesGcmParams => ({
    name: 'AES-GCM',
    iv,
    additionalData: utf8(sealedPlaceText(place)),
    tagLength: BACKUP_TAG_BYTES * 8,
});

/**
 * `value` sealed for this `place`, as the PC's `seal`. Never deflated: the
 * PC opens both, and a list is small.
 */
export async function sealOnPhone(
    value: unknown,
    key: CryptoKey,
    place: string
): Promise<SealedValue> {
    const iv = crypto.getRandomValues(new Uint8Array(BACKUP_IV_BYTES));
    const box = new Uint8Array(
        await crypto.subtle.encrypt(
            cipherAt(iv, place),
            key,
            utf8(JSON.stringify(value))
        )
    );
    // Web Crypto leaves the tag behind the data.
    const end = box.length - BACKUP_TAG_BYTES;
    return {
        v: 1,
        iv: encodeBase64(iv),
        tag: encodeBase64(box.subarray(end)),
        data: encodeBase64(box.subarray(0, end)),
    };
}

/** The value the PC sealed at this `place`, else `unreadable`. */
export async function openOnPhone(
    sealed: unknown,
    key: CryptoKey,
    place: string
): Promise<unknown> {
    try {
        const value = (sealed ?? {}) as Partial<
            Record<keyof SealedValue, unknown>
        >;
        const iv = decodeBase64(value.iv, BACKUP_IV_BYTES);
        const tag = decodeBase64(value.tag, BACKUP_TAG_BYTES);
        const data = decodeBase64(joinedParts(value.data));
        const deflated = value.z === 1;
        if (value.z !== undefined && !deflated)
            throw new Error('not a sealed value');
        if (value.v !== 1 || !iv || !tag || !data)
            throw new Error('not a sealed value');
        // Web Crypto takes the tag behind the data.
        const box = new Uint8Array(data.length + tag.length);
        box.set(data);
        box.set(tag, data.length);
        const plain = await crypto.subtle.decrypt(
            cipherAt(iv, place),
            key,
            box
        );
        const text = deflated
            ? await inflated(plain, BACKUP_MAX_OPENED_BYTES)
            : plain;
        // As the PC's `toString('utf8')`: a mark at the start stays.
        return JSON.parse(
            new TextDecoder('utf-8', { ignoreBOM: true }).decode(text)
        ) as unknown;
    } catch {
        throw new BackupCryptoError('unreadable');
    }
}

export async function isRightPhoneKey(
    check: unknown,
    key: CryptoKey
): Promise<boolean> {
    try {
        const text = await openOnPhone(check, key, BACKUP_KEY_CHECK_PLACE);
        return text === BACKUP_KEY_CHECK_TEXT;
    } catch {
        return false;
    }
}

/** `hashedSegment` of `backup-sender.ts`: the place of an account or a setting. */
export async function phoneHashedSegment(raw: string): Promise<string> {
    const digest = await crypto.subtle.digest('SHA-256', utf8(raw));
    return BACKUP_HASH_PREFIX + bytesToHex(new Uint8Array(digest));
}

/** Raw deflate, stopped past `max`: a damaged backup never takes the memory. */
export async function inflated(
    bytes: ArrayBuffer,
    max: number
): Promise<Bytes> {
    const reader = new Blob([bytes])
        .stream()
        .pipeThrough(new DecompressionStream('deflate-raw'))
        .getReader();
    const parts: Uint8Array[] = [];
    let length = 0;
    for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        length += value.length;
        if (length > max) {
            await reader.cancel();
            throw new Error('too big');
        }
        parts.push(value);
    }
    const whole = new Uint8Array(length);
    let at = 0;
    for (const part of parts) {
        whole.set(part, at);
        at += part.length;
    }
    return whole;
}

const utf8 = (text: string): Bytes => new TextEncoder().encode(text) as Bytes;

/** Byte by byte: a long list is more than one call can take as arguments. */
function encodeBase64(bytes: Uint8Array): string {
    let binary = '';
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return btoa(binary);
}

/**
 * Strict base64, as the PC's: `atob` forgives spaces and a missing « = », so
 * a text that does not come back the same is refused.
 */
function decodeBase64(text: unknown, length?: number): Bytes | null {
    if (typeof text !== 'string') return null;
    let binary: string;
    try {
        binary = atob(text);
    } catch {
        return null;
    }
    if (btoa(binary) !== text) return null;
    if (length !== undefined && binary.length !== length) return null;
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
}
