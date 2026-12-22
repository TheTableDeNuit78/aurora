/**
 * 3R-FIREBASE-PAGE-PREVENUE in the app itself: the base the backup's service
 * opens (`backupBaseOfDrizzle`) is given a fourth callback, which sends the
 * kinds an apply wrote, sorted, to every window still open. The service is
 * replaced by a fake that keeps what it is given: no base, no file, no
 * request.
 */
import { FIREBASE_BACKUP_APPLIED } from '@iptvnator/shared/interfaces/ipc-commands';
import { onCatalogChanged } from '../services/catalog-imported-signal';
import { backupBaseOfDrizzle } from '../services/firebase-backup/backup-base';
import type { FirebaseBackupServiceDeps } from '../services/firebase-backup/backup-service';
import { startFirebaseBackup } from './firebase-backup.events';

/** What each service made was given (`jest.mock` below, hoisted). */
const mockGiven: FirebaseBackupServiceDeps[] = [];
/** Each window's `webContents.send`: two open, one closed, one whose page is gone. */
const mockSend = jest.fn();
const mockSendOther = jest.fn();
const mockSendClosed = jest.fn();
const mockSendGone = jest.fn();

function mockWindow(
    send: (...args: unknown[]) => void,
    closed = false,
    gone = false
) {
    return {
        isDestroyed: () => closed,
        webContents: {
            isDestroyed: () => gone,
            send: (...args: unknown[]) => send(...args),
        },
    };
}

jest.mock('electron', () => ({
    app: { on: jest.fn() },
    BrowserWindow: {
        getAllWindows: () => [
            mockWindow(mockSend),
            mockWindow(mockSendClosed, true),
            mockWindow(mockSendGone, false, true),
            mockWindow(mockSendOther),
        ],
    },
    ipcMain: { handle: jest.fn() },
    net: { isOnline: () => true },
    safeStorage: {},
}));
jest.mock('@iptvnator/shared/database/path-utils', () => ({
    getIptvnatorDataRoot: () => 'aurora-applied-events-test',
}));
jest.mock('../database/connection', () => ({
    getDatabase: jest.fn(() => Promise.resolve({ $client: {} })),
}));
jest.mock('../services/database-worker-client', () => ({
    databaseWorkerClient: { request: jest.fn() },
}));
jest.mock('../services/firebase-backup/backup-base', () => ({
    backupBaseOfDrizzle: jest.fn(() => ({})),
}));
jest.mock('../services/firebase-backup/backup-config', () => ({
    BackupConfigStore: jest.fn(),
}));
jest.mock('../services/firebase-backup/backup-settings-mirror', () => ({
    keepAppSettingsForBackup: jest.fn(),
    readKeptAppSettings: jest.fn(),
}));
jest.mock('../services/firebase-backup/backup-connection-file', () => ({
    FirebaseBackupServiceWithFile: jest.fn(
        (deps: FirebaseBackupServiceDeps) => {
            mockGiven.push(deps);
            return {
                start: () => Promise.resolve(),
                stop: () => undefined,
            };
        }
    ),
}));

describe('firebase-backup.events: the kinds an apply wrote, to every window (3R-FIREBASE-PAGE-PREVENUE)', () => {
    // The service is made once for the module (`backupService`), and the
    // mocks keep their calls from one test to the next: under jest's
    // shuffled order (--randomize, the night pass) the second test ran
    // first and left one more `base()` and `send` behind. Each test starts
    // from no call.
    beforeEach(() => {
        jest.clearAllMocks();
    });

    it('gives the base a callback that sends them sorted on FIREBASE_BACKUP_APPLIED to each open window', async () => {
        startFirebaseBackup();
        expect(mockGiven).toHaveLength(1);
        await mockGiven[0].base();

        const opened = jest.mocked(backupBaseOfDrizzle);
        expect(opened).toHaveBeenCalledTimes(1);
        const onApplied = opened.mock.calls[0][3];
        expect(typeof onApplied).toBe('function');

        onApplied?.(new Set(['position', 'favorite']));

        expect(FIREBASE_BACKUP_APPLIED).toBe('FIREBASE_BACKUP:APPLIED');
        const send = mockSend;
        expect(send).toHaveBeenCalledWith(FIREBASE_BACKUP_APPLIED, [
            'favorite',
            'position',
        ]);
        expect(send).toHaveBeenCalledTimes(1);
        expect(mockSendOther).toHaveBeenCalledWith(FIREBASE_BACKUP_APPLIED, [
            'favorite',
            'position',
        ]);
        expect(mockSendOther).toHaveBeenCalledTimes(1);
        // A window closed, or whose page is gone, is left out; none throws.
        expect(mockSendClosed).not.toHaveBeenCalled();
        expect(mockSendGone).not.toHaveBeenCalled();
    });

    // 3R-TEL-CATEGORIES-FIREBASE-VERS-TEL-F5 (Hugo, 8 Dec 2026 at 22:16,
    // TESTS.md: « pareil quand c'est l'autre PC qui la cache »): categories
    // another PC hid or showed again reach the phone's copy as a change made
    // here does — the titles heard alone never rebuild it.
    it('categories applied tell the phone’s copy once; any other kind never does', async () => {
        startFirebaseBackup();
        await mockGiven[mockGiven.length - 1].base();
        const opened = jest.mocked(backupBaseOfDrizzle);
        const onApplied = opened.mock.calls[opened.mock.calls.length - 1][3];
        const changed = jest.fn();
        const leave = onCatalogChanged(changed);
        try {
            onApplied?.(new Set(['heard', 'heard-link', 'favorite']));
            onApplied?.(new Set(['setting']));
            expect(changed).not.toHaveBeenCalled();

            onApplied?.(new Set(['heard', 'category']));
            expect(changed).toHaveBeenCalledTimes(1);
            expect(mockSend).toHaveBeenLastCalledWith(FIREBASE_BACKUP_APPLIED, [
                'category',
                'heard',
            ]);
        } finally {
            leave();
        }
    });
});
