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
    type FirebaseBackupFileConnection,
    type FirebaseBackupStatus,
} from '@iptvnator/shared/interfaces';
import {
    FIREBASE_BACKUP_APP_SETTINGS,
    FIREBASE_BACKUP_CANCEL_SEND,
    FIREBASE_BACKUP_CHANGE_PASSWORD,
    FIREBASE_BACKUP_CONNECT,
    FIREBASE_BACKUP_DISCONNECT,
    FIREBASE_BACKUP_EXPORT_CONNECTION,
    FIREBASE_BACKUP_FORGOT_PASSWORD,
    FIREBASE_BACKUP_IMPORT_CONNECTION,
    FIREBASE_BACKUP_READ_SETTINGS,
    FIREBASE_BACKUP_SEND_NOW,
    FIREBASE_BACKUP_SETTINGS_RESTORED,
    FIREBASE_BACKUP_STATUS,
    FIREBASE_BACKUP_STATUS_CHANGED,
} from '@iptvnator/shared/interfaces/ipc-commands';
import type {
    FirebaseProjectConfig,
    FirebaseSession,
} from '../services/firebase-backup/firebase-rest-client';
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
/** The app's events listened to (`app.on`), the last listener of each. */
const mockAppListeners = new Map<string, () => void>();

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
    const app = {
        on: (event: string, listener: () => void) =>
            mockAppListeners.set(event, listener),
    };
    return {
        get app() {
            return mockOutsideElectron ? undefined : app;
        },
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
/** Where the titles heard are read back (5-RELECTURE-TITRES-ECOUTES-F3). */
let mockReadHeard: ((request: unknown) => Promise<unknown>) | undefined;

jest.mock('../services/firebase-backup/backup-base', () => ({
    backupBaseOfDrizzle: (
        _db: unknown,
        onSettings?: (settings: Record<string, unknown>) => void,
        onHeard?: () => void,
        _onApplied?: unknown,
        readHeard?: (request: unknown) => Promise<unknown>
    ) => {
        mockBaseOpened++;
        mockOnSettings = onSettings;
        mockOnHeard = onHeard;
        mockReadHeard = readHeard;
        return mockBase;
    },
}));

/** The base's worker, as the main process asks it. */
const mockWorkerRequest = jest.fn();
/** A worker of its own: what it is asked, then its end. */
const mockOwnWorker = jest.fn();

/** C426 B: what the base would hand back at the window's start. */
const mockAtStart = jest.fn(async (..._args: unknown[]) => ({
    showFrenchContentOnly: false,
}));
jest.mock('../services/firebase-backup/backup-settings-mirror', () => ({
    ...jest.requireActual('../services/firebase-backup/backup-settings-mirror'),
    keepAppSettingsAtStart: (...args: unknown[]) => mockAtStart(...args),
}));

jest.mock('../services/database-worker-client', () => ({
    databaseWorkerClient: {
        request: (...args: unknown[]) => mockWorkerRequest(...args),
    },
    DatabaseWorkerClient: class {
        request = async (...args: unknown[]) => mockOwnWorker(...args);
        shutdown = async () => mockOwnWorker('gone');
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

/**
 * The listening's streams (3R-FIREBASE-ECOUTE-DIRECT): the fake Firebase
 * serves none (it answers JSON, the stream retries, and its GETs would
 * count as reads), so they open nowhere; the branch of each is kept, to see
 * that the app listens once ready. Each says at once what Firebase's first
 * event says, an empty branch: the sends wait for it
 * (3R-FIREBASE-ENVOI-SANS-ECRASER), never more.
 */
const mockStreamBranches: string[] = [];
jest.mock('../services/firebase-backup/firebase-stream-client', () => {
    const actual = jest.requireActual<
        typeof import('../services/firebase-backup/firebase-stream-client')
    >('../services/firebase-backup/firebase-stream-client');
    class NoStream extends actual.FirebaseStreamClient {
        open(
            _session: FirebaseSession,
            path: readonly string[],
            handlers: { onEvent: (event: string, data: string) => void }
        ) {
            mockStreamBranches.push(path[path.length - 1]);
            let closed = false;
            setTimeout(() => {
                if (!closed)
                    handlers.onEvent(
                        'put',
                        JSON.stringify({ path: '/', data: null })
                    );
            }, 0);
            return {
                close: (): void => {
                    closed = true;
                },
            };
        }
    }
    return { ...actual, FirebaseStreamClient: NoStream };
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

    readonly clearMarks = (marks: readonly BackupMark[]): void => {
        for (const mark of marks) {
            const id = `${mark.kind}|${mark.key}`;
            if (this.marks.get(id)?.seq === mark.seq) this.marks.delete(id);
        }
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
type PcLiveModule = typeof import('../services/pc-live');

/** The signals the events loaded last listen to (the same modules). */
let signals: SignalsModule | undefined;
/** What the PC's page says, for the same events. */
let pcLive: PcLiveModule['pcLive'] | undefined;

function load(): EventsModule {
    let loaded: EventsModule | undefined;
    jest.isolateModules(() => {
        loaded = jest.requireActual('./firebase-backup.events');
        signals = jest.requireActual('../services/catalog-imported-signal');
        ({ pcLive } = jest.requireActual<PcLiveModule>('../services/pc-live'));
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

    it('registers its eleven commands once, even when asked twice', () => {
        events.registerFirebaseBackupEvents();
        expect(mockHandleCalls.sort()).toEqual(
            [
                // 3R-FIREBASE-TOUT-PETIT: the settings kept, and read back.
                FIREBASE_BACKUP_APP_SETTINGS,
                FIREBASE_BACKUP_READ_SETTINGS,
                FIREBASE_BACKUP_CONNECT,
                FIREBASE_BACKUP_DISCONNECT,
                FIREBASE_BACKUP_SEND_NOW,
                // 3R-FIREBASE-ANNULER-ENVOI-F5: « Annuler », its own command.
                FIREBASE_BACKUP_CANCEL_SEND,
                FIREBASE_BACKUP_STATUS,
                // 3R-FIREBASE-CHANGER-MDP: « Changer le mot de passe ».
                FIREBASE_BACKUP_CHANGE_PASSWORD,
                // « Mot de passe oublié ? » (Hugo #3210): Firebase's e-mail.
                FIREBASE_BACKUP_FORGOT_PASSWORD,
                // 3R-SAUVEGARDE-FICHIER-FIREBASE: the connection in the file.
                FIREBASE_BACKUP_EXPORT_CONNECTION,
                FIREBASE_BACKUP_IMPORT_CONNECTION,
            ].sort()
        );
    });

    // C426 B: only at the window's start does the settings command answer
    // what the window must take.
    it('the settings command answers what to take only at the window start', async () => {
        mockAtStart.mockClear();
        const settings = { theme: 'dark' };
        await expect(
            invoke(FIREBASE_BACKUP_APP_SETTINGS, settings)
        ).resolves.toBeUndefined();
        await expect(
            invoke(FIREBASE_BACKUP_APP_SETTINGS, settings, 'yes')
        ).resolves.toBeUndefined();
        expect(mockAtStart).not.toHaveBeenCalled();
        await expect(
            invoke(FIREBASE_BACKUP_APP_SETTINGS, settings, true)
        ).resolves.toEqual({ showFrenchContentOnly: false });
        expect(mockAtStart).toHaveBeenCalledTimes(1);
        expect(mockAtStart.mock.calls[0][1]).toBe(settings);
    });

    // 3R-FIREBASE-ANNULER-ENVOI-F5 (Hugo, 8 Dec 2026: « impossible
    // d'annuler pendant l'envoie »): « Annuler » reaches the service on its
    // own command, and never starts a send.
    it('« Annuler » is wired: nothing to stop says so, and no send starts', async () => {
        const answer = await invoke<FirebaseBackupAnswer>(
            FIREBASE_BACKUP_CANCEL_SEND
        );
        expect(answer).toMatchObject({ ok: false, error: 'not-sending' });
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

    // The whole way (e-mail, new password, everything sealed again):
    // `backup-service.password.spec.ts`, « Mot de passe oublié ? ».
    it('« Mot de passe oublié ? » is wired: no backup, no e-mail; connected, one e-mail to its address', async () => {
        const none = await invoke<FirebaseBackupAnswer>(
            FIREBASE_BACKUP_FORGOT_PASSWORD
        );
        expect(none).toMatchObject({ ok: false, error: 'not-configured' });
        await signIn(true);
        await waitForState('ready');
        const sent = await invoke<FirebaseBackupAnswer>(
            FIREBASE_BACKUP_FORGOT_PASSWORD
        );
        expect(sent).toMatchObject({ ok: true, error: null });
        expect(
            fake.requests.filter((r) => r.path.includes('accounts:sendOobCode'))
        ).toHaveLength(1);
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
        mockStreamBranches.length = 0;
        await signIn(true);
        await waitForState('ready');
        // Ready, the app listens (3R-FIREBASE-ECOUTE-DIRECT); its streams
        // read nothing here: only the read-backs count below.
        const listening = Date.now() + 3000;
        while (
            mockStreamBranches.indexOf('accounts') < 0 &&
            Date.now() < listening
        )
            await new Promise((resolve) => setTimeout(resolve, 5));
        expect(mockStreamBranches).toContain('accounts');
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

    it('reads the titles heard back in a worker of its own, never the one the clicks wait for (5-RELECTURE-TITRES-ECOUTES-F3)', async () => {
        mockReadHeard = undefined;
        mockWorkerRequest.mockReset();
        mockOwnWorker.mockReset();
        mockOwnWorker.mockReturnValue('read back');
        await signIn(true);
        await waitForState('ready');
        const request = { json: new Uint8Array([123, 125]) };
        await expect(mockReadHeard?.(request)).resolves.toBe('read back');
        expect(mockOwnWorker.mock.calls).toEqual([
            ['DB_READ_BACK_HEARD', request],
            ['gone'],
        ]);
        expect(mockWorkerRequest).not.toHaveBeenCalled();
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

    // 3R-FIREBASE-RESTAURER-COMMANDE-RETIREE (Hugo, 8 Dec 2026 at 08:24:
    // « Pour moi fallait la supprimer »): the page lost its « Restaurer »
    // button (C376 C); the command behind it goes too — every start reads
    // Firebase back, and the other PCs are heard live.
    it('has no « restore » command any more: nothing answers it', () => {
        events.registerFirebaseBackupEvents();
        expect(mockHandleCalls).not.toContain('FIREBASE_BACKUP:RESTORE');
        expect(
            mockHandleCalls.filter((channel) => /RESTORE$/.test(channel))
        ).toEqual([]);
    });

    describe('the connection in the backup file (3R-SAUVEGARDE-FICHIER-FIREBASE)', () => {
        const exported = () =>
            invoke<FirebaseBackupFileConnection | null>(
                FIREBASE_BACKUP_EXPORT_CONNECTION
            );
        const imported = (connection: unknown) =>
            invoke<string>(FIREBASE_BACKUP_IMPORT_CONNECTION, connection);
        const stored = (): Record<string, unknown> =>
            JSON.parse(readFileSync(file(), 'utf8'));

        /** Another PC: its own data folder, this app started on it. */
        const newPc = (): string => {
            const before = mockDataRoot;
            events.stopFirebaseBackup();
            mockDataRoot = mkdtempSync(join(tmpdir(), 'aurora-firebase-pc2-'));
            mockHandlers.clear();
            events = load();
            events.registerFirebaseBackupEvents();
            return before;
        };

        it('connects a new PC with nothing typed, on the same key, never the other PC id', async () => {
            expect(await exported()).toBeNull();
            await signIn(true);
            await waitForState('ready');
            const connection = await exported();
            expect(connection).toMatchObject({
                apiKey: fake.config.apiKey,
                databaseUrl: fake.config.databaseUrl,
                email: 'hugo@example.test',
            });
            expect(Buffer.from(connection?.key ?? '', 'base64')).toHaveLength(
                32
            );
            expect(JSON.stringify(connection)).not.toContain(PASSWORD);
            const firstId = stored()['deviceId'];
            // As in the file: through JSON.
            const inFile: FirebaseBackupFileConnection = JSON.parse(
                JSON.stringify(connection)
            );

            const pc1 = newPc();
            try {
                expect(
                    (await invoke<FirebaseBackupStatus>(FIREBASE_BACKUP_STATUS))
                        .configured
                ).toBe(false);
                expect(await imported(inFile)).toBe('restored');
                const status = await waitForState('ready');
                expect(status).toMatchObject({
                    configured: true,
                    email: 'hugo@example.test',
                    lastError: null,
                });
                expect((await exported())?.key).toBe(inFile.key);
                expect(stored()['deviceId']).toEqual(expect.any(String));
                expect(stored()['deviceId']).not.toBe(firstId);
                // Sealed on this PC as a sign-in seals them.
                const onDisk = readFileSync(file(), 'utf8');
                expect(onDisk).not.toContain(inFile.session.refreshToken);
                expect(onDisk).not.toContain(inFile.key);
                mockBase.put(POSITION_KEY, 6161);
                expect(
                    await invoke<FirebaseBackupAnswer>(FIREBASE_BACKUP_SEND_NOW)
                ).toMatchObject({ ok: true, error: null });
                expect(JSON.stringify(fake.snapshot())).toContain('6161');
            } finally {
                rmSync(pc1, { recursive: true, force: true });
            }
        });

        it('a PC connected keeps its own; a broken connection writes nothing', async () => {
            await signIn(true);
            await waitForState('ready');
            const connection = await exported();
            const before = readFileSync(file(), 'utf8');
            const other = { ...connection, email: 'autre@example.test' };
            expect(await imported(other)).toBe('kept');
            expect(readFileSync(file(), 'utf8')).toBe(before);

            const pc1 = newPc();
            try {
                const broken: unknown[] = [
                    null,
                    'text',
                    [],
                    { ...connection, key: 'abc' },
                    { ...connection, key: Buffer.alloc(16).toString('base64') },
                    { ...connection, apiKey: '' },
                    { ...connection, session: undefined },
                    {
                        ...connection,
                        session: { ...connection?.session, expiresAt: '1' },
                    },
                    {
                        ...connection,
                        session: { ...connection?.session, refreshToken: '' },
                    },
                ];
                for (const value of broken)
                    expect(await imported(value)).toBe('invalid');
                expect(existsSync(file())).toBe(false);
                expect(
                    (await invoke<FirebaseBackupStatus>(FIREBASE_BACKUP_STATUS))
                        .configured
                ).toBe(false);
            } finally {
                rmSync(pc1, { recursive: true, force: true });
            }
        });

        it('one waiting for its password takes the same backup only', async () => {
            await signIn(true);
            await waitForState('ready');
            const connection = await exported();
            // This PC knows the backup but lost its session and its key.
            const waiting = { ...stored() };
            delete waiting['session'];
            delete waiting['key'];
            writeFileSync(file(), JSON.stringify(waiting));
            const id = waiting['deviceId'];
            expect(
                await imported({ ...connection, email: 'autre@example.test' })
            ).toBe('kept');
            expect(stored()).toEqual(waiting);
            expect(await imported(connection)).toBe('restored');
            expect(stored()['deviceId']).toBe(id);
            expect((await waitForState('ready')).configured).toBe(true);
        });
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
        // A film plays: his phone hears it closed with Aurora (the mobile
        // app, 5.1), well before the second a change waits for.
        const film = 'http://provider.test/movie/u/p/1.mkv';
        pcLive?.follow({
            said: () => ({
                playing: [film],
                without: [],
                stopped: [],
                losses: [],
                seen: [],
                film: { title: 'Le film' },
            }),
            onChange: () => undefined,
            take: async () => null,
        });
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
        const written = JSON.stringify(fake.snapshot());
        expect(written).toContain('9876');
        expect(written).toContain('"live":');
        // Sealed: a stream's address holds its account's password.
        expect(written).not.toContain(film);
        const status = await invoke<FirebaseBackupStatus>(
            FIREBASE_BACKUP_STATUS
        );
        expect(status.state).toBe('off');
    });

    // 3R-FIREBASE-PAS-CONNECTE-COINCE (Hugo, 7 Dec 2026: « ça reste pas
    // connecté jusqu'à ce que je relance l'application »): Aurora opened
    // again while it closed keeps this process, its quit unfinished.
    it('a window opened after the quit stopped the backup: it runs again, once the last send is over', async () => {
        await signIn(true);
        await waitForState('ready');
        const openWindow = mockAppListeners.get('browser-window-created');
        expect(openWindow).toBeDefined();
        let releaseLocal: () => void = () => undefined;
        const slowLocal = new Promise<void>((resolve) => {
            releaseLocal = resolve;
        });
        const waiting = events.withFirebaseBackupBeforeQuit(slowLocal);
        // The window comes during the last send: nothing starts before it ends.
        openWindow?.();
        await new Promise((resolve) => setTimeout(resolve, 20));
        mockBase.put(POSITION_KEY, 4321);
        releaseLocal();
        await waiting;
        expect(JSON.stringify(fake.snapshot())).toContain('4321');
        const started = await waitForState('ready');
        expect(started.configured).toBe(true);
        // The new engine sends what is written after.
        mockBase.put(POSITION_KEY, 5555);
        await invoke<FirebaseBackupAnswer>(FIREBASE_BACKUP_SEND_NOW);
        expect(JSON.stringify(fake.snapshot())).toContain('5555');
    });

    it('a window opened once the teardown began, or with no quit: the backup is not started again', async () => {
        await signIn(true);
        await waitForState('ready');
        const openWindow = mockAppListeners.get('browser-window-created');
        // The first window of a start: the running backup is kept as it is.
        openWindow?.();
        await new Promise((resolve) => setTimeout(resolve, 20));
        expect(mockBaseOpened).toBe(1);
        await events.withFirebaseBackupBeforeQuit(null);
        events.stopFirebaseBackup();
        openWindow?.();
        await new Promise((resolve) => setTimeout(resolve, 50));
        const status = await invoke<FirebaseBackupStatus>(
            FIREBASE_BACKUP_STATUS
        );
        expect(status.state).toBe('off');
        expect(mockBaseOpened).toBe(1);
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
