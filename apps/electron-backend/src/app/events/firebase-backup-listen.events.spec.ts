/**
 * 3R-FIREBASE-ECOUTE-DIRECT in the app itself: the one service
 * `firebase-backup.events.ts` makes is given a stream client for its
 * engines (`runner.createListenClient`) — without it, the listening never
 * opens in the exe. The service is replaced by a fake that keeps what it is
 * given: no base, no file, no request.
 */
import type { FirebaseBackupServiceDeps } from '../services/firebase-backup/backup-service';
import { FirebaseStreamClient } from '../services/firebase-backup/firebase-stream-client';
import { startFirebaseBackup } from './firebase-backup.events';

/** What each service made was given (`jest.mock` below, hoisted). */
const mockGiven: FirebaseBackupServiceDeps[] = [];

jest.mock('electron', () => ({
    app: { on: jest.fn() },
    BrowserWindow: { getAllWindows: () => [] },
    ipcMain: { handle: jest.fn() },
    net: { isOnline: () => true },
    safeStorage: {},
}));
jest.mock('@iptvnator/shared/database/path-utils', () => ({
    getIptvnatorDataRoot: () => 'aurora-listen-events-test',
}));
jest.mock('../database/connection', () => ({ getDatabase: jest.fn() }));
jest.mock('../services/database-worker-client', () => ({
    databaseWorkerClient: { request: jest.fn() },
}));
jest.mock('../services/firebase-backup/backup-base', () => ({
    backupBaseOfDrizzle: jest.fn(),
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

describe('firebase-backup.events: the listening of the exe (3R-FIREBASE-ECOUTE-DIRECT)', () => {
    it('gives its service a stream client for the project, for each engine', () => {
        startFirebaseBackup();

        expect(mockGiven).toHaveLength(1);
        const deps = mockGiven[0];
        expect(typeof deps.runner?.createListenClient).toBe('function');
        const project = {
            apiKey: 'k',
            databaseUrl: 'https://aurora-test.example.app',
        };
        expect(deps.runner?.createListenClient?.(project)).toBeInstanceOf(
            FirebaseStreamClient
        );
    });
});
