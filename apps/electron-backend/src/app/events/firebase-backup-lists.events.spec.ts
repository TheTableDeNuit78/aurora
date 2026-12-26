import {
    FIREBASE_BACKUP_KEEP_LISTS,
    FIREBASE_BACKUP_READ_LISTS,
} from '@iptvnator/shared/interfaces/ipc-commands';

type Handler = (...args: unknown[]) => unknown;

const mockHandlers = new Map<string, Handler>();
const mockHandleCalls: string[] = [];
/** `true`: Electron is missing (the startup's tests run in plain node). */
let mockOutsideElectron = false;
const mockDatabase = { $client: 'the base' };
const mockKeep = jest.fn();
const mockRead = jest.fn();
const mockTitleListsChanged = jest.fn();

jest.mock('electron', () => {
    const ipcMain = {
        handle: (channel: string, handler: Handler) => {
            mockHandleCalls.push(channel);
            mockHandlers.set(channel, handler);
        },
    };
    return {
        get ipcMain() {
            return mockOutsideElectron ? undefined : ipcMain;
        },
    };
});

jest.mock('../database/connection', () => ({
    getDatabase: jest.fn(async () => mockDatabase),
}));

jest.mock('../services/hosted-mirror-signal', () => ({
    pcTitleListsChanged: () => mockTitleListsChanged(),
}));

jest.mock('../services/firebase-backup/backup-lists-mirror', () => ({
    keepListsForBackup: (...args: unknown[]) => mockKeep(...args),
    readKeptLists: (...args: unknown[]) => mockRead(...args),
}));

type EventsModule = typeof import('./firebase-backup-lists.events');

function load(): EventsModule {
    let loaded: EventsModule | undefined;
    jest.isolateModules(() => {
        loaded = jest.requireActual('./firebase-backup-lists.events');
    });
    return loaded as EventsModule;
}

async function invoke(channel: string, ...args: unknown[]): Promise<unknown> {
    const handler = mockHandlers.get(channel);
    if (handler === undefined) throw new Error(`no handler for ${channel}`);
    return handler({}, ...args);
}

interface Deps {
    database: () => Promise<unknown>;
    log: (message: string, error?: unknown) => void;
}

/** 3R-FIREBASE-TOUT-PETIT: the lists' two IPC commands. */
describe('firebase-backup-lists.events', () => {
    beforeEach(() => {
        mockHandlers.clear();
        mockHandleCalls.length = 0;
        mockKeep.mockReset();
        mockRead.mockReset();
        mockTitleListsChanged.mockReset();
        mockOutsideElectron = false;
    });

    it('registers its two commands once', () => {
        const events = load();
        events.registerFirebaseBackupListsEvents();
        events.registerFirebaseBackupListsEvents();
        expect(mockHandleCalls).toEqual([
            FIREBASE_BACKUP_KEEP_LISTS,
            FIREBASE_BACKUP_READ_LISTS,
        ]);
    });

    it('hands what the window gives to the base, and answers nothing', async () => {
        load().registerFirebaseBackupListsEvents();
        mockKeep.mockResolvedValue(2);
        const lists = { homeHidden: '["a"]' };
        await expect(
            invoke(FIREBASE_BACKUP_KEEP_LISTS, lists)
        ).resolves.toBeUndefined();
        expect(mockKeep).toHaveBeenCalledTimes(1);
        const [deps, given] = mockKeep.mock.calls[0] as [Deps, unknown];
        expect(given).toBe(lists);
        await expect(deps.database()).resolves.toBe(mockDatabase);
        expect(typeof deps.log).toBe('function');
    });

    it('idea 122: tells his phone’s server when his lists of titles moved, and only then', async () => {
        load().registerFirebaseBackupListsEvents();
        const hand = (lists: unknown) =>
            invoke(FIREBASE_BACKUP_KEEP_LISTS, lists);
        await hand(null);
        await hand({ homeHidden: '["a"]' });
        expect(mockTitleListsChanged).not.toHaveBeenCalled();
        await hand({ homeHidden: '["a"]', titleLists: '[1]' });
        await hand({ homeHidden: '["b"]', titleLists: '[1]' });
        expect(mockTitleListsChanged).toHaveBeenCalledTimes(1);
        await hand({ titleLists: '[2]' });
        expect(mockTitleListsChanged).toHaveBeenCalledTimes(2);
    });

    it('answers the lists kept in the base', async () => {
        load().registerFirebaseBackupListsEvents();
        const kept = { homeHidden: '["b"]' };
        mockRead.mockResolvedValue(kept);
        await expect(invoke(FIREBASE_BACKUP_READ_LISTS)).resolves.toBe(kept);
        expect(mockRead).toHaveBeenCalledTimes(1);
        const [deps] = mockRead.mock.calls[0] as [Deps];
        await expect(deps.database()).resolves.toBe(mockDatabase);
    });

    it('logs the error’s name and code, never its text', () => {
        load().registerFirebaseBackupListsEvents();
        mockKeep.mockResolvedValue(0);
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => {
            /* silent */
        });
        try {
            void invoke(FIREBASE_BACKUP_KEEP_LISTS, {});
            const [deps] = mockKeep.mock.calls[0] as [Deps];
            deps.log(
                'the lists were not kept',
                Object.assign(new Error('aurora:dashboard-hidden [3]'), {
                    code: 'SQLITE_BUSY',
                })
            );
            expect(warn).toHaveBeenCalledWith(
                '[firebase-backup] the lists were not kept',
                'Error',
                'SQLITE_BUSY'
            );
            expect(JSON.stringify(warn.mock.calls)).not.toContain(
                'aurora:dashboard-hidden'
            );
        } finally {
            warn.mockRestore();
        }
    });

    it('outside Electron, registers nothing and throws nothing', () => {
        mockOutsideElectron = true;
        expect(() => load().registerFirebaseBackupListsEvents()).not.toThrow();
        expect(mockHandleCalls).toEqual([]);
    });
});
