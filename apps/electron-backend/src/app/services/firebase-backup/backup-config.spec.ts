import { randomBytes } from 'node:crypto';
import {
    mkdtempSync,
    readdirSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BackupConfigStore } from './backup-config';
import type { BackupConfig, BackupSettings } from './backup-config';
import type { SecretBox } from './backup-crypto';
import type { FirebaseSession } from './firebase-rest-client';

/** A stand-in for `safeStorage`: only a box with the same secret opens. */
function fakeBox(secret: string, available = true): SecretBox {
    const head = Buffer.from(`${secret}:`, 'utf8');
    const flip = (data: Buffer): Buffer =>
        Buffer.from(Array.from(data, (byte) => byte ^ 0x5a));
    return {
        isEncryptionAvailable: () => available,
        encryptString: (text) =>
            Buffer.concat([head, flip(Buffer.from(text, 'utf8'))]),
        decryptString: (data) => {
            if (!data.subarray(0, head.length).equals(head))
                throw new Error('Error while decrypting the ciphertext');
            return flip(data.subarray(head.length)).toString('utf8');
        },
    };
}

const SETTINGS: BackupSettings = {
    apiKey: 'web-api-key-123',
    databaseUrl: 'https://hugo-default-rtdb.europe-west1.firebasedatabase.app',
    email: 'hugo@example.test',
    deviceId: 'pc-salon',
};

const SESSION: FirebaseSession = {
    uid: 'uid-hugo',
    email: 'hugo@example.test',
    idToken: 'ID-TOKEN-very-secret-0123456789',
    refreshToken: 'REFRESH-TOKEN-very-secret-9876543210',
    expiresAt: 1_800_000_000_000,
};

describe('BackupConfigStore', () => {
    let folder: string;
    let filePath: string;
    let key: Buffer;

    beforeEach(() => {
        folder = mkdtempSync(join(tmpdir(), 'backup-config-'));
        filePath = join(folder, 'firebase-backup.json');
        key = randomBytes(32);
    });

    afterEach(() => {
        rmSync(folder, { recursive: true, force: true });
    });

    const full = (): BackupConfig => ({
        settings: SETTINGS,
        session: SESSION,
        key,
    });

    it('reads back exactly what it wrote', () => {
        const store = new BackupConfigStore({ filePath, box: fakeBox('w1') });
        expect(store.write(full())).toBe('saved');

        const again = new BackupConfigStore({ filePath, box: fakeBox('w1') });
        const read = again.read();
        expect(read.settings).toEqual(SETTINGS);
        expect(read.session).toEqual(SESSION);
        expect(read.key).not.toBeNull();
        expect(read.key?.equals(key)).toBe(true);
    });

    it('never writes a secret in clear', () => {
        const store = new BackupConfigStore({ filePath, box: fakeBox('w1') });
        expect(store.write(full())).toBe('saved');
        const text = readFileSync(filePath, 'utf8');

        expect(text).not.toContain(SESSION.idToken);
        expect(text).not.toContain(SESSION.refreshToken);
        expect(text).not.toContain(key.toString('base64'));
        expect(text).not.toContain(key.toString('hex'));
        // The plain part is there: the file is the one just written.
        expect(text).toContain(SETTINGS.databaseUrl);
    });

    it('leaves no temporary file beside it', () => {
        const store = new BackupConfigStore({ filePath, box: fakeBox('w1') });
        store.write(full());
        store.saveSession({ ...SESSION, idToken: 'ID-TOKEN-2' });
        expect(readdirSync(folder)).toEqual(['firebase-backup.json']);
    });

    it('is « not configured », without throwing, for a missing file', () => {
        const store = new BackupConfigStore({ filePath, box: fakeBox('w1') });
        expect(() => store.read()).not.toThrow();
        expect(store.read()).toEqual({ settings: null, session: null, key: null });
    });

    it('is « not configured » for broken JSON', () => {
        writeFileSync(filePath, '{"apiKey": "web-api-key-123", "datab');
        const store = new BackupConfigStore({ filePath, box: fakeBox('w1') });
        expect(store.read()).toEqual({ settings: null, session: null, key: null });
    });

    it.each(['apiKey', 'databaseUrl', 'email', 'deviceId'])(
        'is « not configured » when %s is missing or empty',
        (field) => {
            const store = new BackupConfigStore({
                filePath,
                box: fakeBox('w1'),
            });
            store.write(full());
            const stored = JSON.parse(readFileSync(filePath, 'utf8'));
            delete stored[field];
            writeFileSync(filePath, JSON.stringify(stored));
            expect(store.read()).toEqual({
                settings: null,
                session: null,
                key: null,
            });

            stored[field] = '';
            writeFileSync(filePath, JSON.stringify(stored));
            expect(store.read().settings).toBeNull();
        }
    );

    it('is « not configured » for JSON that is not an object', () => {
        const store = new BackupConfigStore({ filePath, box: fakeBox('w1') });
        for (const text of ['null', '42', '"text"', '[]']) {
            writeFileSync(filePath, text);
            expect(store.read().settings).toBeNull();
        }
    });

    it('reads the settings but not the secrets another Windows session sealed', () => {
        new BackupConfigStore({ filePath, box: fakeBox('w1') }).write(full());

        const other = new BackupConfigStore({ filePath, box: fakeBox('w2') });
        expect(() => other.read()).not.toThrow();
        expect(other.read()).toEqual({
            settings: SETTINGS,
            session: null,
            key: null,
        });
    });

    it('drops a sealed session that is not a session', () => {
        const box = fakeBox('w1');
        const store = new BackupConfigStore({ filePath, box });
        store.write(full());
        const stored = JSON.parse(readFileSync(filePath, 'utf8'));
        stored.session = box
            .encryptString(JSON.stringify({ uid: 'uid-hugo' }))
            .toString('base64');
        writeFileSync(filePath, JSON.stringify(stored));

        const read = store.read();
        expect(read.settings).toEqual(SETTINGS);
        expect(read.session).toBeNull();
        expect(read.key?.equals(key)).toBe(true);
    });

    it('never keeps the secrets in clear when Windows cannot seal them', () => {
        const store = new BackupConfigStore({
            filePath,
            box: fakeBox('w1', false),
        });
        expect(store.write(full())).toBe('no-secure-storage');
        const text = readFileSync(filePath, 'utf8');
        expect(text).not.toContain(SESSION.idToken);
        expect(text).not.toContain(SESSION.refreshToken);
        expect(text).not.toContain(key.toString('base64'));
        expect(store.read()).toEqual({
            settings: SETTINGS,
            session: null,
            key: null,
        });
    });

    it('keeps the key when only the session is renewed', () => {
        const store = new BackupConfigStore({ filePath, box: fakeBox('w1') });
        store.write(full());
        const renewed = { ...SESSION, idToken: 'ID-TOKEN-2', expiresAt: 2 };
        expect(store.saveSession(renewed)).toBe('saved');

        const read = store.read();
        expect(read.session).toEqual(renewed);
        expect(read.key?.equals(key)).toBe(true);
        expect(read.settings).toEqual(SETTINGS);
    });

    it('refuses to save a session when nothing is configured', () => {
        const store = new BackupConfigStore({ filePath, box: fakeBox('w1') });
        expect(store.saveSession(SESSION)).toBe('failed');
        expect(readdirSync(folder)).toEqual([]);
    });

    it('forgets everything on clear, and a missing file is cleared too', () => {
        const store = new BackupConfigStore({ filePath, box: fakeBox('w1') });
        store.write(full());
        expect(store.clear()).toBe(true);
        expect(readdirSync(folder)).toEqual([]);
        expect(store.clear()).toBe(true);
        expect(store.read().settings).toBeNull();
    });

    it('fails, without throwing, when the folder does not exist', () => {
        const store = new BackupConfigStore({
            filePath: join(folder, 'missing', 'firebase-backup.json'),
            box: fakeBox('w1'),
        });
        expect(store.write(full())).toBe('failed');
    });

    it('never reads nor writes in the old Aurora data folder', () => {
        const store = new BackupConfigStore({
            filePath: 'C:\\Users\\Hugo\\AppData\\Roaming\\aurora\\firebase-backup.json',
            box: fakeBox('w1'),
        });
        expect(store.write(full())).toBe('failed');
        expect(store.read().settings).toBeNull();
        expect(store.clear()).toBe(false);
    });
});
