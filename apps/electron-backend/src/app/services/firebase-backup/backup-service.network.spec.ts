/**
 * 3R-FIREBASE-HORS-LIGNE-ETAT: the service gives Electron's `isOnline` to
 * each engine; « Se déconnecter » then « Se connecter » leaves one watch of
 * the network alive, never two. A fake client (no server), fake timers.
 */
import type { BackupRestoreResult } from '@iptvnator/shared/database';
import type {
    FirebaseBackupSignIn,
    FirebaseBackupStatus,
} from '@iptvnator/shared/interfaces';
import type { BackupConfig } from './backup-config';
import { FirebaseBackupService } from './backup-service';
import type {
    BackupBase,
    BackupConfigPort,
    BackupServiceClient,
} from './backup-service';
import type { FirebaseSession } from './firebase-rest-client';

const EMPTY: BackupConfig = { settings: null, session: null, key: null };
const NOTHING: BackupRestoreResult = {
    applied: 0,
    kept: 0,
    waiting: 0,
    unchanged: 0,
    ignored: 0,
    failed: 0,
};
const SIGN_IN: FirebaseBackupSignIn = {
    apiKey: 'api-key',
    databaseUrl: 'https://backup.example.test',
    email: 'hugo@example.test',
    password: 'Tres-Secret-42',
    create: false,
};

describe('FirebaseBackupService and the network (3R-FIREBASE-HORS-LIGNE-ETAT)', () => {
    let online: boolean;
    let isOnline: jest.Mock<boolean, []>;
    let saved: BackupConfig;
    let published: FirebaseBackupStatus[];
    let service: FirebaseBackupService;

    /** The promises settle; the clock does not move. */
    const settle = (): Promise<void> => jest.advanceTimersByTimeAsync(0);

    beforeEach(() => {
        jest.useFakeTimers({ now: new Date('2026-12-04T03:00:00Z') });
        online = true;
        isOnline = jest.fn<boolean, []>(() => online);
        saved = EMPTY;
        published = [];
        const session: FirebaseSession = {
            uid: 'uid-1',
            email: SIGN_IN.email,
            idToken: 'id-token',
            refreshToken: 'refresh-token',
            expiresAt: Date.now() + 3_600_000,
        };
        const store: BackupConfigPort = {
            read: () => saved,
            write: (config) => {
                saved = config;
                return 'saved';
            },
            saveSession: (next) => {
                saved = { ...saved, session: next };
                return 'saved';
            },
            clear: () => {
                saved = EMPTY;
                return true;
            },
        };
        const client: BackupServiceClient = {
            signIn: async () => session,
            signUp: async () => session,
            read: async () => ({ value: null, session }),
            update: async () => session,
        };
        const base: BackupBase = {
            readMarks: () => [],
            readItem: () => null,
            clearMarks: () => undefined,
            localAccountIds: () => [],
            apply: () => NOTHING,
        };
        service = new FirebaseBackupService({
            store,
            createClient: () => client,
            base: async () => base,
            deriveKey: async () => Buffer.alloc(32, 7),
            newDeviceId: () => 'pc-1',
            publish: (status) => published.push(status),
            isOnline,
        });
    });

    afterEach(() => {
        service.stop();
        jest.useRealTimers();
    });

    const connected = async (): Promise<void> => {
        expect((await service.connect(SIGN_IN)).ok).toBe(true);
        await settle();
        expect(service.status().state).toBe('ready');
    };

    it('shows « Hors ligne » on the Settings page within 5 s of the network lost', async () => {
        await connected();

        online = false;
        await jest.advanceTimersByTimeAsync(5_000);

        expect(service.status().lastError).toBe('offline');
        expect(published[published.length - 1].lastError).toBe('offline');

        online = true;
        await jest.advanceTimersByTimeAsync(5_000);
        expect(service.status().lastError).toBeNull();
    });

    it('« Se déconnecter » then « Se connecter »: one watch of the network, never two', async () => {
        await connected();
        await jest.advanceTimersByTimeAsync(5_000);
        expect(isOnline).toHaveBeenCalledTimes(1);

        expect((await service.disconnect()).ok).toBe(true);
        await jest.advanceTimersByTimeAsync(5_000);
        expect(isOnline).toHaveBeenCalledTimes(1);

        await connected();
        await jest.advanceTimersByTimeAsync(15_000);

        // Once per 5 s: the new engine's watch only.
        expect(isOnline).toHaveBeenCalledTimes(4);
    });

    it('« Restaurer depuis Firebase »: the old engine’s watch stops with it', async () => {
        await connected();
        expect((await service.restore()).ok).toBe(true);

        await jest.advanceTimersByTimeAsync(15_000);

        expect(isOnline).toHaveBeenCalledTimes(3);
    });

    it('reads the network no more once the app closed', async () => {
        await connected();
        await jest.advanceTimersByTimeAsync(5_000);
        expect(isOnline).toHaveBeenCalledTimes(1);

        await service.flushBeforeQuit();
        await jest.advanceTimersByTimeAsync(60_000);

        expect(isOnline).toHaveBeenCalledTimes(1);
    });
});
