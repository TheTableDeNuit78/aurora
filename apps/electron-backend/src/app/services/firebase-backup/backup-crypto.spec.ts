import { randomBytes, scryptSync } from 'node:crypto';
import {
    BackupCryptoError,
    deriveBackupKey,
    isRightKey,
    keyCheck,
    lockKey,
    newKeyParams,
    openSealed,
    seal,
    unlockKey,
    type BackupKeyParams,
    type SealedValue,
    type SecretBox,
} from './backup-crypto';

const ACCOUNT = {
    url: 'http://provider.example:8080/player_api.php',
    username: 'hugo-iptv',
    password: 'p@ss/Wörd 😀 42',
};
const PLACE = 'accounts/acc-1';
const PASSWORD = 'Tres-Secret-42';
const SALT_A = Buffer.alloc(16, 0xa1).toString('base64');
const SALT_B = Buffer.alloc(16, 0xb2).toString('base64');
/** The smallest settings the app accepts: quick to derive in the essays. */
const SMALL: BackupKeyParams = { v: 1, salt: SALT_A, n: 16384, r: 8, p: 1 };

const newKey = (): Buffer => randomBytes(32);

/** Runs `open` and checks it fails as `unreadable`, nothing else. */
function unreadable(open: () => unknown): void {
    let caught: unknown = null;
    try {
        open();
    } catch (error) {
        caught = error;
    }
    expect(caught).toBeInstanceOf(BackupCryptoError);
    expect((caught as BackupCryptoError).code).toBe('unreadable');
}

type Part = 'iv' | 'tag' | 'data';

/** `sealed` with one bit flipped in byte `at` of `part` (< 0: from the end). */
function flipByte(sealed: SealedValue, part: Part, at: number): SealedValue {
    // A small value: its `data` is one string, never parts.
    const bytes = Buffer.from(sealed[part] as string, 'base64');
    const index = at < 0 ? bytes.length + at : at;
    bytes[index] ^= 0x01;
    const copy: { -readonly [K in keyof SealedValue]: SealedValue[K] } = {
        ...sealed,
    };
    copy[part] = bytes.toString('base64');
    return copy;
}

const PREFIX = Buffer.from('DPAPI', 'ascii');
const MASK = 0x5a;

function masked(bytes: Uint8Array): Buffer {
    const out = Buffer.alloc(bytes.length);
    for (let i = 0; i < bytes.length; i++) out[i] = bytes[i] ^ MASK;
    return out;
}

interface CountingBox extends SecretBox {
    /** Each call to the OS: 'encrypt' or 'decrypt'. */
    readonly asked: string[];
}

/**
 * Stands for Windows' DPAPI: a header, then every byte masked; anything
 * without the header is refused, as `decryptString` refuses it.
 */
function fakeBox(
    options: { readonly available?: boolean; readonly backend?: string } = {}
): CountingBox {
    const asked: string[] = [];
    const box: CountingBox = {
        asked,
        isEncryptionAvailable: () => options.available ?? true,
        encryptString: (text: string): Buffer => {
            asked.push('encrypt');
            return Buffer.concat([PREFIX, masked(Buffer.from(text, 'utf8'))]);
        },
        decryptString: (data: Buffer): string => {
            asked.push('decrypt');
            if (!data.subarray(0, PREFIX.length).equals(PREFIX))
                throw new Error('Error while decrypting the ciphertext');
            return masked(data.subarray(PREFIX.length)).toString('utf8');
        },
    };
    const backend = options.backend;
    return backend === undefined
        ? box
        : { ...box, getSelectedStorageBackend: () => backend };
}

describe('seal and openSealed', () => {
    it('give an account back exactly', () => {
        const key = newKey();
        const sealed = seal(ACCOUNT, key, PLACE);
        expect(openSealed(sealed, key, PLACE)).toEqual(ACCOUNT);
    });

    it('give back every kind of JSON value', () => {
        const key = newKey();
        for (const value of [
            'text',
            '',
            0,
            -12.5,
            true,
            null,
            [1, 'two', null],
            { nested: { list: [{ a: 1 }], empty: {} } },
        ])
            expect(openSealed(seal(value, key, PLACE), key, PLACE)).toEqual(
                value
            );
    });

    it('seal to base64 parts of the right sizes, nothing readable', () => {
        const sealed = seal(ACCOUNT, newKey(), PLACE);
        expect(Object.keys(sealed).sort()).toEqual(['data', 'iv', 'tag', 'v']);
        expect(sealed.v).toBe(1);
        expect(Buffer.from(sealed.iv, 'base64')).toHaveLength(12);
        expect(Buffer.from(sealed.tag, 'base64')).toHaveLength(16);
        expect(typeof sealed.data).toBe('string');
        const data = Buffer.from(sealed.data as string, 'base64');
        const stored = JSON.stringify(sealed);
        for (const secret of [ACCOUNT.username, 'p@ss', 'provider.example']) {
            expect(data.includes(secret)).toBe(false);
            expect(stored).not.toContain(secret);
        }
    });

    it('never seal the same value twice the same way', () => {
        const key = newKey();
        const first = seal(ACCOUNT, key, PLACE);
        const second = seal(ACCOUNT, key, PLACE);
        expect(second.data).not.toBe(first.data);
        expect(second.iv).not.toBe(first.iv);
        expect(second.tag).not.toBe(first.tag);
        const ivs = new Set<string>();
        for (let i = 0; i < 50; i++) ivs.add(seal('x', key, PLACE).iv);
        expect(ivs.size).toBe(50);
    });

    it('refuse a wrong key as unreadable', () => {
        const sealed = seal(ACCOUNT, newKey(), PLACE);
        unreadable(() => openSealed(sealed, newKey(), PLACE));
        unreadable(() => openSealed(sealed, Buffer.alloc(32), PLACE));
        unreadable(() => openSealed(sealed, Buffer.alloc(16), PLACE));
    });

    it.each<[Part, number]>([
        ['data', 0],
        ['data', -1],
        ['tag', 0],
        ['tag', -1],
        ['iv', 0],
        ['iv', -1],
    ])('refuse one byte changed in %s (byte %i) as unreadable', (part, at) => {
        const key = newKey();
        const sealed = seal(ACCOUNT, key, PLACE);
        const changed = flipByte(sealed, part, at);
        expect(changed[part]).not.toBe(sealed[part]);
        unreadable(() => openSealed(changed, key, PLACE));
        // The untouched value still opens: only the change is refused.
        expect(openSealed(sealed, key, PLACE)).toEqual(ACCOUNT);
    });

    it('refuse a value moved to another place as unreadable', () => {
        const key = newKey();
        const sealed = seal(ACCOUNT, key, PLACE);
        for (const elsewhere of [
            'accounts/acc-2',
            `${PLACE}/`,
            '',
            'key-check',
            'ACCOUNTS/ACC-1',
        ])
            unreadable(() => openSealed(sealed, key, elsewhere));
        const nowhere = seal(ACCOUNT, key, '');
        unreadable(() => openSealed(nowhere, key, PLACE));
        expect(openSealed(nowhere, key, '')).toEqual(ACCOUNT);
    });

    it('refuse a wrong shape as unreadable', () => {
        const key = newKey();
        const sealed = seal(ACCOUNT, key, PLACE);
        const tag = Buffer.from(sealed.tag, 'base64');
        for (const odd of [
            null,
            undefined,
            {},
            'text',
            42,
            [sealed.iv, sealed.tag, sealed.data],
            { ...sealed, v: 2 },
            { ...sealed, v: '1' },
            { iv: sealed.iv, tag: sealed.tag, data: sealed.data },
            { ...sealed, iv: randomBytes(8).toString('base64') },
            { ...sealed, iv: randomBytes(16).toString('base64') },
            { ...sealed, tag: tag.subarray(0, 12).toString('base64') },
            { ...sealed, tag: tag.subarray(0, 4).toString('base64') },
            { ...sealed, data: 42 },
            { ...sealed, data: `${sealed.data}!` },
            { ...sealed, iv: ` ${sealed.iv}` },
            { ...sealed, data: sealed.data.slice(0, -1) },
        ])
            unreadable(() => openSealed(odd, key, PLACE));
    });

    it('refuse to seal with a key that is not 32 bytes, or a value JSON drops', () => {
        expect(() => seal(ACCOUNT, Buffer.alloc(16), PLACE)).toThrow(TypeError);
        expect(() => seal(ACCOUNT, Buffer.alloc(33), PLACE)).toThrow(TypeError);
        expect(() => seal(undefined, newKey(), PLACE)).toThrow(TypeError);
        expect(() => seal(() => 1, newKey(), PLACE)).toThrow(TypeError);
    });
});

describe('keyCheck and isRightKey', () => {
    it('tell the right key from another', () => {
        const key = newKey();
        const check = keyCheck(key);
        expect(isRightKey(check, key)).toBe(true);
        expect(isRightKey(check, newKey())).toBe(false);
        expect(isRightKey(keyCheck(newKey()), key)).toBe(false);
    });

    it('stay true through JSON, as the check travels in the backup', () => {
        const key = newKey();
        const travelled: unknown = JSON.parse(JSON.stringify(keyCheck(key)));
        expect(isRightKey(travelled, key)).toBe(true);
    });

    it('never throw, and say false for anything else', () => {
        const key = newKey();
        for (const odd of [
            null,
            undefined,
            {},
            'aurora-backup-key-check-v1',
            seal('aurora-backup-key-check-v1', key, PLACE),
            seal('something else', key, 'key-check'),
            flipByte(keyCheck(key), 'tag', 0),
        ])
            expect(isRightKey(odd, key)).toBe(false);
    });

    it('give a new check every time, each one right', () => {
        const key = newKey();
        const first = keyCheck(key);
        const second = keyCheck(key);
        expect(second.data).not.toBe(first.data);
        expect(isRightKey(first, key) && isRightKey(second, key)).toBe(true);
    });
});

describe('deriveBackupKey', () => {
    it('gives the same 32-byte key for the same password and settings', async () => {
        const first = await deriveBackupKey(PASSWORD, SMALL);
        const second = await deriveBackupKey(PASSWORD, { ...SMALL });
        expect(first).toHaveLength(32);
        expect(first.equals(second)).toBe(true);
    });

    it('is the real scrypt of the password, with each setting used', async () => {
        const salt = Buffer.from(SALT_A, 'base64');
        const small = await deriveBackupKey(PASSWORD, SMALL);
        expect(
            small.equals(
                scryptSync(PASSWORD, salt, 32, { N: 16384, r: 8, p: 1 })
            )
        ).toBe(true);
        const other = { ...SMALL, n: 32768, r: 9, p: 2 };
        const unicode = 'p@ss Wörd 😀';
        const larger = await deriveBackupKey(unicode, other);
        expect(
            larger.equals(
                scryptSync(unicode, salt, 32, {
                    N: 32768,
                    r: 9,
                    p: 2,
                    maxmem: 64 * 1024 * 1024,
                })
            )
        ).toBe(true);
    });

    it('gives another key for another salt or another password', async () => {
        const key = await deriveBackupKey(PASSWORD, SMALL);
        const otherSalt = await deriveBackupKey(PASSWORD, {
            ...SMALL,
            salt: SALT_B,
        });
        const otherPassword = await deriveBackupKey('Tres-Secret-43', SMALL);
        expect(otherSalt.equals(key)).toBe(false);
        expect(otherPassword.equals(key)).toBe(false);
        expect(otherSalt.equals(otherPassword)).toBe(false);
    });

    it.each<[string, unknown]>([
        ['no settings', null],
        ['a text', 'n=16384'],
        ['v 2', { ...SMALL, v: 2 }],
        ['no v', { ...SMALL, v: undefined }],
        ['a salt that is not base64', { ...SMALL, salt: 'not base64!' }],
        ['a salt of 15 bytes', { ...SMALL, salt: 'oaGhoaGhoaGhoaGhoaGh' }],
        [
            'a salt of 17 bytes',
            { ...SMALL, salt: Buffer.alloc(17, 1).toString('base64') },
        ],
        // 16 bytes, but the last character carries bits base64 drops.
        [
            'a salt not written canonically',
            { ...SMALL, salt: `${'A'.repeat(21)}B==` },
        ],
        ['a salt with a space', { ...SMALL, salt: ` ${SALT_A}` }],
        ['a salt that is a number', { ...SMALL, salt: 16 }],
        ['n under 2^14', { ...SMALL, n: 8192 }],
        ['n over 2^20', { ...SMALL, n: 2097152 }],
        ['n not a power of two', { ...SMALL, n: 49152 }],
        ['n not an integer', { ...SMALL, n: 16384.5 }],
        ['n as text', { ...SMALL, n: '16384' }],
        ['n infinite', { ...SMALL, n: Number.POSITIVE_INFINITY }],
        ['n NaN', { ...SMALL, n: Number.NaN }],
        ['r under 8', { ...SMALL, r: 7 }],
        ['r over 16', { ...SMALL, r: 17 }],
        ['r not an integer', { ...SMALL, r: 8.5 }],
        ['p 0', { ...SMALL, p: 0 }],
        ['p over 4', { ...SMALL, p: 5 }],
        ['1 GiB of memory (n 2^20, r 8)', { ...SMALL, n: 1048576 }],
        ['512 MiB of memory (n 2^18, r 16)', { ...SMALL, n: 262144, r: 16 }],
    ])('refuses %s as bad-params, before any work', async (_what, params) => {
        const started = Date.now();
        const attempt = deriveBackupKey(PASSWORD, params as BackupKeyParams);
        await expect(attempt).rejects.toBeInstanceOf(BackupCryptoError);
        await expect(attempt).rejects.toMatchObject({ code: 'bad-params' });
        // scrypt at these sizes takes far longer than this.
        expect(Date.now() - started).toBeLessThan(250);
    });

    it('refuses a password that is not text', async () => {
        await expect(
            deriveBackupKey(42 as unknown as string, SMALL)
        ).rejects.toThrow(TypeError);
    });
});

describe('newKeyParams', () => {
    it("gives today's settings with a new random salt of 16 bytes", () => {
        const first = newKeyParams();
        const second = newKeyParams();
        expect(first).toEqual({
            v: 1,
            salt: expect.any(String),
            n: 32768,
            r: 8,
            p: 1,
        });
        expect(Buffer.from(first.salt, 'base64')).toHaveLength(16);
        expect(second.salt).not.toBe(first.salt);
    });

    it('goes from the password to a sealed account and back, through JSON and the OS', async () => {
        const params: BackupKeyParams = JSON.parse(
            JSON.stringify(newKeyParams())
        );
        const key = await deriveBackupKey(PASSWORD, params);
        const check = keyCheck(key);
        const sealed = seal(ACCOUNT, key, PLACE);
        const box = fakeBox();
        const locked = lockKey(key, box);
        expect(locked).not.toBeNull();
        // Later, the key comes back from the OS, never from the password.
        const again = unlockKey(locked ?? '', box) ?? Buffer.alloc(0);
        expect(isRightKey(check, again)).toBe(true);
        expect(openSealed(sealed, again, PLACE)).toEqual(ACCOUNT);
        // And the same password on another PC gives the same key.
        const elsewhere = await deriveBackupKey(PASSWORD, params);
        expect(elsewhere.equals(key)).toBe(true);
    });
});

describe('lockKey and unlockKey', () => {
    it('give the same key back', () => {
        const key = newKey();
        const box = fakeBox();
        const locked = lockKey(key, box);
        expect(typeof locked).toBe('string');
        const again = unlockKey(locked ?? '', box);
        expect(again).not.toBeNull();
        expect(again?.equals(key)).toBe(true);
        expect(box.asked).toEqual(['encrypt', 'decrypt']);
    });

    it('never hand the key over readable', () => {
        const key = newKey();
        const locked = lockKey(key, fakeBox()) ?? '';
        const base64 = key.toString('base64');
        expect(locked).not.toContain(base64);
        const bytes = Buffer.from(locked, 'base64');
        expect(bytes.includes(key)).toBe(false);
        expect(bytes.includes(base64)).toBe(false);
        expect(bytes.subarray(0, PREFIX.length).equals(PREFIX)).toBe(true);
    });

    it('give null when the OS cannot encrypt, without handing it the key', () => {
        const box = fakeBox({ available: false });
        expect(lockKey(newKey(), box)).toBeNull();
        expect(box.asked).toEqual([]);
    });

    it("give null on Linux's basic_text, and lock with a real store", () => {
        const plain = fakeBox({ backend: 'basic_text' });
        expect(lockKey(newKey(), plain)).toBeNull();
        expect(plain.asked).toEqual([]);
        const key = newKey();
        const gnome = fakeBox({ backend: 'gnome_libsecret' });
        const locked = lockKey(key, gnome);
        expect(locked).not.toBeNull();
        expect(unlockKey(locked ?? '', gnome)?.equals(key)).toBe(true);
    });

    it('give null when the box hands the key back readable', () => {
        const key = newKey();
        const echo: SecretBox = {
            isEncryptionAvailable: () => true,
            encryptString: (text) => Buffer.from(text, 'utf8'),
            decryptString: (data) => data.toString('utf8'),
        };
        const wrapped: SecretBox = {
            ...echo,
            encryptString: (text) =>
                Buffer.concat([PREFIX, Buffer.from(text, 'utf8'), PREFIX]),
        };
        const raw: SecretBox = {
            ...echo,
            encryptString: () => Buffer.concat([PREFIX, key]),
        };
        for (const box of [echo, wrapped, raw])
            expect(lockKey(key, box)).toBeNull();
    });

    it('give null when the box fails or gives nothing', () => {
        const box = fakeBox();
        const broken: SecretBox = {
            ...box,
            encryptString: () => {
                throw new Error('Encryption is not available.');
            },
        };
        const unsure: SecretBox = {
            ...box,
            isEncryptionAvailable: () => {
                throw new Error('not ready');
            },
        };
        const lost: SecretBox = {
            ...box,
            getSelectedStorageBackend: () => {
                throw new Error('not ready');
            },
        };
        const empty: SecretBox = {
            ...box,
            encryptString: () => Buffer.alloc(0),
        };
        for (const odd of [broken, unsure, lost, empty])
            expect(lockKey(newKey(), odd)).toBeNull();
    });

    it('refuse to lock something that is not a 32-byte key', () => {
        const box = fakeBox();
        expect(() => lockKey(Buffer.alloc(16), box)).toThrow(TypeError);
        expect(box.asked).toEqual([]);
    });

    it('unlockKey gives null for a damaged or foreign text, without throwing', () => {
        const key = newKey();
        const box = fakeBox();
        const locked = lockKey(key, box) ?? '';
        const bytes = Buffer.from(locked, 'base64');
        bytes[0] ^= 0x01;
        const short = Buffer.concat([
            PREFIX,
            masked(Buffer.from(newKey().subarray(0, 16).toString('base64'))),
        ]);
        const failing: SecretBox = {
            ...box,
            decryptString: () => {
                throw new Error('Error while decrypting the ciphertext');
            },
        };
        const cases: [string, SecretBox][] = [
            ['', box],
            ['not base64!', box],
            [`${locked}=`, box],
            [` ${locked}`, box],
            [bytes.toString('base64'), box],
            [key.toString('base64'), box],
            [short.toString('base64'), box],
            [locked, failing],
        ];
        for (const [text, from] of cases) {
            let got: Buffer | null = Buffer.alloc(0);
            expect(() => {
                got = unlockKey(text, from);
            }).not.toThrow();
            expect(got).toBeNull();
        }
        // The right text still opens.
        expect(unlockKey(locked, box)?.equals(key)).toBe(true);
    });
});
