import {
    existsSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type {
    BackupMark,
    BackupRestoreResult,
    RemoteBackupItem,
} from '@iptvnator/shared/database';
import {
    HEARD_FRENCH_CHANGED_EVENT,
    type FirebaseBackupAnswer,
    type FirebaseBackupStatus,
} from '@iptvnator/shared/interfaces';
import {
    FIREBASE_BACKUP_APP_SETTINGS,
    FIREBASE_BACKUP_CHANGE_PASSWORD,
    FIREBASE_BACKUP_CONNECT,
    FIREBASE_BACKUP_DISCONNECT,
    FIREBASE_BACKUP_READ_SETTINGS,
    FIREBASE_BACKUP_RESTORE,
    FIREBASE_BACKUP_SEND_NOW,
    FIREBASE_BACKUP_SETTINGS_RESTORED,
    FIREBASE_BACKUP_STATUS,
    FIREBASE_BACKUP_STATUS_CHANGED,
} from '@iptvnator/shared/interfaces/ipc-commands';
import type { FirebaseProjectConfig } from '../services/firebase-backup/firebase-rest-client';
import {
    startFakeFirebase,
    type FakeFirebase,
} from '../services/firebase-backup/testing/fake-firebase';

/**
 * The backup's IPC commands and its start and quit, against the fake
 * Firebase: Electron simulated (its IPC, a sealing box, one window), the
 * base in memory. The password is looked for everywhere it must not be.
 */

type Handler = (...args: unknown[]) => unknown;

const mockHandlers = new Map<string, Handler>();
const mockHandleCalls: string[] = [];
const mockSent: { channel: string; status: unknown }[] = [];
let mockDataRoot = '';
let mockFakeUrls: Partial<FirebaseProjectConfig> = {};
let mockBaseOpened = 0;
/** `true`: Electron is missing (the startup's tests run in plain node). */
let mockOutsideElectron = false;

jest.mock('electron', () => {
    const head = Buffer.from('sealed:');
    const flip = (data: Buffer): Buffer =>
        Buffer.from(data.map((byte) => byte ^ 0x5a));
    const ipcMain = {
        handle: (channel: string, handler: Handler) => {
            mockHandleCalls.push(channel);
            mockHandlers.set(channel, handler);
        },
    };
    const safeStorage = {
        isEncryptionAvailable: () => true,
        encryptString: (text: string) =>
            Buffer.concat([head, flip(Buffer.from(text, 'utf8'))]),
        decryptString: (data: Buffer) => {
            if (!data.subarray(0, head.length).equals(head))
                throw new Error('Error while decrypting the ciphertext');
            return flip(data.subarray(head.length)).toString('utf8');
        },
    };
    return {
        get ipcMain() {
            return mockOutsideElectron ? undefined : ipcMain;
        },
        get safeStorage() {
            return mockOutsideElectron ? undefined : safeStorage;
        },
        BrowserWindow: {
            getAllWindows: () => [
                {
                    isDestroyed: () => false,
                    webContents: {
                        isDestroyed: () => false,
                        send: (channel: string, status: unknown) =>
                            mockSent.push({ channel, status }),
                    },
                },
            ],
        },
    };
});

jest.mock('@iptvnator/shared/database/path-utils', () => ({
    getIptvnatorDataRoot: () => mockDataRoot,
}));

/** While set, the app's base is not open yet (a slow start). */
let mockDatabaseGate: Promise<void> | null = null;

jest.mock('../database/connection', () => ({
    getDatabase: jest.fn(async () => {
        if (mockDatabaseGate !== null) await mockDatabaseGate;
        return {};
    }),
}));

/** What the base was given to tell the windows of settings read back. */
let mockOnSettings: ((settings: Record<string, unknown>) => void) | undefined;
/** And of titles heard read back (3R-ECOUTE-TOUT). */
let mockOnHeard: (() => void) | undefined;

jest.mock('../services/firebase-backup/backup-base', () => ({
    backupBaseOfDrizzle: (
        _db: unknown,
        onSettings?: (settings: Record<string, unknown>) => void,
        onHeard?: () => void
    ) => {
        mockBaseOpened++;
        mockOnSettings = onSettings;
        mockOnHeard = onHeard;
        return mockBase;
    },
}));

/** The base's worker, as the main process asks it. */
const mockWorkerRequest = jest.fn();

jest.mock('../services/database-worker-client', () => ({
    databaseWorkerClient: {
        request: (...args: unknown[]) => mockWorkerRequest(...args),
    },
}));

// The app's client, sent to the fake Firebase's sign-in and token addresses.
jest.mock('../services/firebase-backup/firebase-rest-client', () => {
    const actual = jest.requireActual<
        typeof import('../services/firebase-backup/firebase-rest-client')
    >('../services/firebase-backup/firebase-rest-client');
    class TowardsTheFake extends actual.FirebaseRestClient {
        constructor(config: FirebaseProjectConfig) {
            super({ ...config, ...mockFakeUrls });
        }
    }
    return { ...actual, FirebaseRestClient: TowardsTheFake };
});

const NONE: BackupRestoreResult = {
    applied: 0,
    kept: 0,
    waiting: 0,
    unchanged: 0,
    ignored: 0,
    failed: 0,
};

/** The base's queue and items, in memory. */
class MemoryQueue {
    private seq = 0;
    readonly marks = new Map<string, BackupMark>();
    private readonly items = new Map<string, Record<string, unknown>>();
    readonly applied: RemoteBackupItem[][] = [];

    put(key: string, seconds: number): void {
        const id = `position|${key}`;
        this.seq++;
        this.items.set(id, {
            position_seconds: seconds,
            duration_seconds: 7000,
            updated_at: '2026-12-01 12:00:00',
        });
        this.marks.set(id, {
            kind: 'position',
            key,
            op: 'put',
            changedAt: 1_000 + this.seq,
            seq: this.seq,
        });
    }

    readonly readMarks = (limit: number): BackupMark[] =>
        [...this.marks.values()].sort((a, b) => a.seq - b.seq).slice(0, limit);

    readonly readItem = (mark: BackupMark) => {
        const value = this.items.get(`${mark.kind}|${mark.key}`);
        return value === undefined ? null : { ...value };
    };

    readonly clearMark = (mark: BackupMark): boolean => {
        const id = `${mark.kind}|${mark.key}`;
        if (this.marks.get(id)?.seq !== mark.seq) return false;
        this.marks.delete(id);
        return true;
    };

    readonly localAccountIds = (): string[] => [ACCOUNT_ID];

    readonly apply = (items: readonly RemoteBackupItem[]) => {
        this.applied.push([...items]);
        return { ...NONE, applied: items.length };
    };
}

const SEP = String.fromCharCode(0x1f);
const ACCOUNT_ID = 'acc-1';
const POSITION_KEY = [ACCOUNT_ID, 'vod', '101'].join(SEP);
const PASSWORD = 'Tres-Secret-42';
let mockBase = new MemoryQueue();

type EventsModule = typeof import('./firebase-backup.events');
type SignalsModule = typeof import('../services/catalog-imported-signal');

/** The signals the events loaded last listen to (the same modules). */
let signals: SignalsModule | undefined;

function load(): EventsModule {
    let loaded: EventsModule | undefined;
    jest.isolateModules(() => {
        loaded = jest.requireActual('./firebase-backup.events');
        signals = jest.requireActual('../services/catalog-imported-signal');
    });
    return loaded as EventsModule;
}

async function invoke<T>(channel: string, ...args: unknown[]): Promise<T> {
    const handler = mockHandlers.get(channel);
    if (handler === undefined) throw new Error(`no handler for ${channel}`);
    return (await handler({}, ...args)) as T;
}

async function waitForState(
    state: FirebaseBackupStatus['state'],
    ms = 8000
): Promise<FirebaseBackupStatus> {
    const end = Date.now() + ms;
    for (;;) {
        const status = await invoke<FirebaseBackupStatus>(
            FIREBASE_BACKUP_STATUS
        );
        if (status.state === state) return status;
        if (Date.now() > end)
            throw new Error(`waitForState: still ${status.state}`);
        await new Promise((resolve) => setTimeout(resolve, 10));
    }
}

describe('firebase-backup.events', () => {
    let fake: FakeFirebase;
    let events: EventsModule;
    const file = (): string => join(mockDataRoot, 'firebase-backup.json');

    const signIn = (create: boolean, password = PASSWORD) =>
        invoke<FirebaseBackupAnswer>(FIREBASE_BACKUP_CONNECT, {
            apiKey: fake.config.apiKey,
            databaseUrl: fake.config.databaseUrl,
            email: 'hugo@example.test',
            password,
            create,
        });

    beforeEach(async () => {
        fake = await startFakeFirebase();
        mockFakeUrls = {
            identityUrl: fake.config.identityUrl,
            tokenUrl: fake.config.tokenUrl,
        };
        mockDataRoot = mkdtempSync(join(tmpdir(), 'aurora-firebase-events-'));
        mockBase = new MemoryQueue();
        mockBaseOpened = 0;
        mockDatabaseGate = null;
        mockHandlers.clear();
        mockHandleCalls.length = 0;
        mockSent.length = 0;
        events = load();
        events.registerFirebaseBackupEvents();
    });

    afterEach(async () => {
        events.stopFirebaseBackup();
        await fake.close();
        rmSync(mockDataRoot, { recursive: true, force: true });
    });

    it('registers its eight commands once, even when asked twice', () => {
        events.registerFirebaseBackupEvents();
        expect(mockHandleCalls.sort()).toEqual(
            [
                // 3R-FIREBASE-TOUT-PETIT: the settings kept, and read back.
                FIREBASE_BACKUP_APP_SETTINGS,
                FIREBASE_BACKUP_READ_SETTINGS,
                FIREBASE_BACKUP_CONNECT,
                FIREBASE_BACKUP_DISCONNECT,
                FIREBASE_BACKUP_RESTORE,
                FIREBASE_BACKUP_SEND_NOW,
                FIREBASE_BACKUP_STATUS,
                // 3R-FIREBASE-CHANGER-MDP: « Changer le mot de passe ».
                FIREBASE_BACKUP_CHANGE_PASSWORD,
            ].sort()
        );
    });

    it('« Changer le mot de passe » is wired: the demand reaches the service as it is', async () => {
        const answer = await invoke<FirebaseBackupAnswer>(
            FIREBASE_BACKUP_CHANGE_PASSWORD,
            {}
        );
        expect(answer).toMatchObject({ ok: false, error: 'missing-fields' });
        const same = await invoke<FirebaseBackupAnswer>(
            FIREBASE_BACKUP_CHANGE_PASSWORD,
            {
                oldPassword: PASSWORD,
                newPassword: PASSWORD,
            }
        );
        expect(same).toMatchObject({ ok: false, error: 'same-password' });
        const weak = await invoke<FirebaseBackupAnswer>(
            FIREBASE_BACKUP_CHANGE_PASSWORD,
            {
                oldPassword: PASSWORD,
                newPassword: 'abc',
            }
        );
        expect(weak).toMatchObject({ ok: false, error: 'weak-password' });
    });

    it('« Changer le mot de passe » on a connected backup: a refused demand asks nothing of Firebase accounts', async () => {
        await signIn(true);
        await waitForState('ready');
        // Only the account requests: a real change always signs in first;
        // the sending in the background may still talk to the database.
        const identity = (): number =>
            fake.requests.filter((r) => r.path.startsWith('/identitytoolkit/'))
                .length;
        const before = identity();
        expect(
            await invoke<FirebaseBackupAnswer>(
                FIREBASE_BACKUP_CHANGE_PASSWORD,
                {}
            )
        ).toMatchObject({ ok: false, error: 'missing-fields' });
        expect(
            await invoke<FirebaseBackupAnswer>(
                FIREBASE_BACKUP_CHANGE_PASSWORD,
                {
                    oldPassword: PASSWORD,
                    newPassword: PASSWORD,
                }
            )
        ).toMatchObject({ ok: false, error: 'same-password' });
        expect(identity()).toBe(before);
    });

    it('without a backup: not configured, no base opened, no request at the start', async () => {
        events.startFirebaseBackup();
        await new Promise((resolve) => setTimeout(resolve, 50));
        const status = await invoke<FirebaseBackupStatus>(
            FIREBASE_BACKUP_STATUS
        );
        expect(status).toMatchObject({ configured: false, state: 'off' });
        expect(mockBaseOpened).toBe(0);
        expect(fake.requests).toHaveLength(0);
    });

    it('signs in (making the account): the password is in no answer, no status and not in the file', async () => {
        const answer = await signIn(true);
        expect(answer.ok).toBe(true);
        expect(answer.error).toBeNull();
        const status = await waitForState('ready');
        expect(status).toMatchObject({
            configured: true,
            email: 'hugo@example.test',
            databaseUrl: fake.config.databaseUrl,
        });
        const written = readFileSync(file(), 'utf8');
        expect(written).toContain('hugo@example.test');
        expect(written).not.toContain(PASSWORD);
        expect(written).not.toContain('password');
        expect(JSON.stringify(answer)).not.toContain(PASSWORD);
        expect(JSON.stringify(status)).not.toContain(PASSWORD);
        expect(mockSent.length).toBeGreaterThan(0);
        expect(
            mockSent.every(
                (sent) => sent.channel === FIREBASE_BACKUP_STATUS_CHANGED
            )
        ).toBe(true);
        expect(JSON.stringify(mockSent)).not.toContain(PASSWORD);
        expect(mockBaseOpened).toBe(1);
    });

    it('tells every window of the settings a read-back wrote (3R-FIREBASE-TOUT-PETIT)', async () => {
        mockOnSettings = undefined;
        await signIn(true);
        await waitForState('ready');
        expect(typeof mockOnSettings).toBe('function');
        mockSent.length = 0;
        mockOnSettings?.({ theme: 'dark' });
        expect(mockSent).toEqual([
            {
                channel: FIREBASE_BACKUP_SETTINGS_RESTORED,
                status: { theme: 'dark' },
            },
        ]);
    });

    it('reads the branches of an account added once its catalog is saved; one deleted, nothing (3R-FIREBASE-RELIRE-COMPTE-NEUF)', async () => {
        let ids = [ACCOUNT_ID];
        mockBase = Object.assign(new MemoryQueue(), {
            localAccountIds: (): string[] => ids,
        });
        await signIn(true);
        await waitForState('ready');
        const reads = (branch: string): number =>
            fake.requests.filter(
                (r) => r.method === 'GET' && r.path.endsWith(`/${branch}.json`)
            ).length;
        const heard = reads('heard');
        const accounts = reads('accounts');

        // The same accounts, then one deleted: nothing is asked of Firebase.
        signals?.signalCatalogImported();
        ids = [];
        signals?.signalAccountsRemoved();
        signals?.signalCatalogImported();
        await new Promise((resolve) => setTimeout(resolve, 100));
        expect(reads('heard')).toBe(heard);

        ids = [ACCOUNT_ID, 'acc-2'];
        signals?.signalCatalogImported();
        const end = Date.now() + 3000;
        while (reads('heard') === heard && Date.now() < end)
            await new Promise((resolve) => setTimeout(resolve, 5));

        expect(reads('heard')).toBe(heard + 1);
        expect(reads('accounts')).toBe(accounts);
    });

    it('has the worker read the titles heard again, then tells every window (3R-ECOUTE-TOUT)', async () => {
        mockOnHeard = undefined;
        mockWorkerRequest.mockReset();
        mockWorkerRequest.mockResolvedValue(true);
        await signIn(true);
        await waitForState('ready');
        expect(typeof mockOnHeard).toBe('function');
        const heardSent = () =>
            mockSent.filter(
                (sent) => sent.channel === HEARD_FRENCH_CHANGED_EVENT
            );
        const settle = () => new Promise((resolve) => setImmediate(resolve));

        mockOnHeard?.();
        await settle();
        expect(mockWorkerRequest.mock.calls).toEqual([
            ['DB_RELOAD_HEARD_FRENCH', {}],
        ]);
        expect(heardSent()).toEqual([
            { channel: HEARD_FRENCH_CHANGED_EVENT, status: undefined },
        ]);

        // The worker fails: nothing told, nothing thrown, the failure said.
        mockSent.length = 0;
        mockWorkerRequest.mockRejectedValue(new Error('worker gone'));
        const warn = jest
            .spyOn(console, 'warn')
            .mockImplementation(() => undefined);
        expect(() => mockOnHeard?.()).not.toThrow();
        await settle();
        expect(heardSent()).toEqual([]);
        expect(warn).toHaveBeenCalled();
        warn.mockRestore();
    });

    it('a wrong password: its code, and nothing written on this PC', async () => {
        await signIn(true);
        await waitForState('ready');
        await invoke(FIREBASE_BACKUP_DISCONNECT);
        expect(existsSync(file())).toBe(false);
        const answer = await signIn(false, 'not-the-password');
        expect(answer).toMatchObject({ ok: false, error: 'wrong-credentials' });
        expect(answer.status.configured).toBe(false);
        expect(existsSync(file())).toBe(false);
    });

    it('empty fields: refused before any request', async () => {
        const answer = await invoke<FirebaseBackupAnswer>(
            FIREBASE_BACKUP_CONNECT,
            {
                apiKey: ' ',
                databaseUrl: '',
                email: 'hugo@example.test',
                password: PASSWORD,
                create: false,
            }
        );
        expect(answer).toMatchObject({ ok: false, error: 'missing-fields' });
        expect(fake.requests).toHaveLength(0);
    });

    it('« Envoyer maintenant » sends the queue to Firebase at once', async () => {
        await signIn(true);
        await waitForState('ready');
        mockBase.put(POSITION_KEY, 4242);
        const answer = await invoke<FirebaseBackupAnswer>(
            FIREBASE_BACKUP_SEND_NOW
        );
        expect(answer).toMatchObject({ ok: true, error: null });
        expect(JSON.stringify(fake.snapshot())).toContain('4242');
        expect(mockBase.marks.size).toBe(0);
    });

    it('« Restaurer » reads Firebase back with a new engine, then sends again', async () => {
        await signIn(true);
        await waitForState('ready');
        const reads = (): number =>
            fake.requests.filter((request) => request.method === 'GET').length;
        const before = reads();
        const answer = await invoke<FirebaseBackupAnswer>(
            FIREBASE_BACKUP_RESTORE
        );
        expect(answer).toMatchObject({ ok: true, error: null });
        expect(reads()).toBeGreaterThan(before);
        expect(answer.status.state).toMatch(/^(ready|sending)$/);
    });

    it('« Se déconnecter »: the engine stops, the file goes, the queue stays, the fields come back filled', async () => {
        await signIn(true);
        await waitForState('ready');
        mockBase.put(POSITION_KEY, 77);
        const answer = await invoke<FirebaseBackupAnswer>(
            FIREBASE_BACKUP_DISCONNECT
        );
        expect(answer.ok).toBe(true);
        expect(answer.status).toMatchObject({
            configured: false,
            state: 'off',
            email: 'hugo@example.test',
            apiKey: fake.config.apiKey,
        });
        expect(existsSync(file())).toBe(false);
        expect(mockBase.marks.size).toBe(1);
        const sent = await invoke<FirebaseBackupAnswer>(
            FIREBASE_BACKUP_SEND_NOW
        );
        expect(sent.ok).toBe(false);
        expect(JSON.stringify(fake.snapshot())).not.toContain(
            '"position_seconds":77'
        );
    });

    it('the quit: no backup → the other waits unchanged; a backup → its last send after them, then stopped', async () => {
        const local = Promise.resolve();
        expect(events.withFirebaseBackupBeforeQuit(null)).toBeNull();
        expect(events.withFirebaseBackupBeforeQuit(local)).toBe(local);

        await signIn(true);
        await waitForState('ready');
        let localDone = false;
        const slowLocal = new Promise<void>((resolve) =>
            setTimeout(() => {
                // The last position, written by a quit wait.
                mockBase.put(POSITION_KEY, 9876);
                localDone = true;
                resolve();
            }, 30)
        );
        const waiting = events.withFirebaseBackupBeforeQuit(slowLocal);
        expect(waiting).not.toBeNull();
        expect(waiting).not.toBe(slowLocal);
        await waiting;
        expect(localDone).toBe(true);
        expect(JSON.stringify(fake.snapshot())).toContain('9876');
        const status = await invoke<FirebaseBackupStatus>(
            FIREBASE_BACKUP_STATUS
        );
        expect(status.state).toBe('off');
    });

    it('outside Electron: nothing registers, nothing starts, nothing throws', async () => {
        mockOutsideElectron = true;
        try {
            const outside = load();
            const before = mockHandleCalls.length;
            expect(() => outside.registerFirebaseBackupEvents()).not.toThrow();
            expect(() => outside.startFirebaseBackup()).not.toThrow();
            await new Promise((resolve) => setTimeout(resolve, 20));
            expect(mockHandleCalls).toHaveLength(before);
            expect(mockBaseOpened).toBe(0);
            expect(outside.withFirebaseBackupBeforeQuit(null)).toBeNull();
            expect(() => outside.stopFirebaseBackup()).not.toThrow();
        } finally {
            mockOutsideElectron = false;
        }
    });

    /** The statuses pushed to the window so far, in order. */
    const pushedStatuses = (): FirebaseBackupStatus[] =>
        mockSent
            .filter((sent) => sent.channel === FIREBASE_BACKUP_STATUS_CHANGED)
            .map((sent) => sent.status as FirebaseBackupStatus);

    /** The app started again: the same settings file, a new service. */
    const restartApp = (): void => {
        events.stopFirebaseBackup();
        events = load();
        events.registerFirebaseBackupEvents();
    };

    // 3R-FIREBASE-PAS-CONNECTE-AU-DEMARRAGE (Hugo, 6 Dec 2026, his two PCs):
    // « Pas connecté » over « Connecté : <e-mail> » just after the start.
    it('the start with a backup set, the base slow to open: never « off », then « ready » pushed', async () => {
        await signIn(true);
        await waitForState('ready');
        let openDatabase: () => void = () => undefined;
        mockDatabaseGate = new Promise<void>((resolve) => {
            openDatabase = resolve;
        });
        restartApp();
        mockSent.length = 0;
        // The page opened before the start, then during it.
        const early = await invoke<FirebaseBackupStatus>(
            FIREBASE_BACKUP_STATUS
        );
        events.startFirebaseBackup();
        const starting = await invoke<FirebaseBackupStatus>(
            FIREBASE_BACKUP_STATUS
        );
        for (const status of [early, starting]) {
            expect(status.state).not.toBe('off');
            expect(status.configured).toBe(true);
        }
        openDatabase();
        await waitForState('ready');
        const pushed = pushedStatuses().map((status) => status.state);
        expect(pushed).toContain('ready');
        expect(pushed).not.toContain('off');
    });

    // 3R-FIREBASE-CONNEXION-SANS-RELANCE (Hugo, 6 Dec 2026 about 23:22, his
    // capture): signed in over « Mot de passe à retaper (clé de
    // chiffrement) », the card stayed there until a restart.
    it('« Se connecter » over « Mot de passe à retaper »: the card ends on « À jour », without a restart', async () => {
        await signIn(true);
        await waitForState('ready');
        events.stopFirebaseBackup();
        // This PC lost its key: « Mot de passe à retaper ».
        const stored = JSON.parse(readFileSync(file(), 'utf8')) as Record<
            string,
            unknown
        >;
        delete stored['key'];
        writeFileSync(file(), JSON.stringify(stored));
        restartApp();
        events.startFirebaseBackup();
        const before = await invoke<FirebaseBackupStatus>(
            FIREBASE_BACKUP_STATUS
        );
        expect(before.state).toBe('needs-backup-key');
        mockSent.length = 0;
        const answer = await signIn(false);
        const pushedBeforeAnswer = pushedStatuses().length;
        expect(answer.ok).toBe(true);
        expect(['restoring', 'ready', 'sending']).toContain(
            answer.status.state
        );
        await waitForState('ready');
        const pushed = pushedStatuses();
        expect(pushed.map((s) => s.state)).toContain('ready');
        // The card, as the window gets them: the pushes before the answer,
        // the answer, then the pushes after.
        const shown = [
            ...pushed.slice(0, pushedBeforeAnswer),
            answer.status,
            ...pushed.slice(pushedBeforeAnswer),
        ];
        for (const status of shown) {
            expect(status.state).not.toBe('needs-backup-key');
            expect(status.state).not.toBe('off');
        }
        expect(shown[shown.length - 1]).toMatchObject({
            configured: true,
            state: 'ready',
        });
    });
});
