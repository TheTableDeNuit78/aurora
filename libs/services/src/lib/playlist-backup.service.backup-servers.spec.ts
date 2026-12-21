import {
    Playlist,
    PlaylistBackupManifestV1,
    XtreamPlaylistBackupEntry,
} from '@iptvnator/shared/interfaces';
import {
    createPlaylistBackupService,
    createStatefulBackupCollaborators,
    FakeBackupBackendState,
} from './playlist-backup.service.test-helpers';

/**
 * C96-2 B: an Xtream account's backup addresses leave with its export and
 * come back with its import; an archive written before them still restores.
 */
describe('PlaylistBackupService — Xtream backup addresses', () => {
    const electronWindow = window as unknown as { electron?: unknown };

    beforeEach(() => {
        electronWindow.electron = {};
    });

    afterEach(() => {
        delete electronWindow.electron;
        jest.restoreAllMocks();
        localStorage.clear();
    });

    function seedState(backupServerUrls?: string[]): FakeBackupBackendState {
        return {
            playlists: [
                {
                    _id: 'xtream-1',
                    title: 'Xtream Portal',
                    count: 0,
                    importDate: '2026-07-01T00:00:00.000Z',
                    lastUsage: '2026-07-01T00:00:00.000Z',
                    autoRefresh: false,
                    position: 1,
                    serverUrl: 'http://portal.example.com',
                    username: 'user',
                    password: 'pass',
                    ...(backupServerUrls ? { backupServerUrls } : {}),
                } as Playlist,
            ],
            rawM3uByPlaylistId: new Map(),
            xtreamCategories: [],
            xtreamFavorites: [],
            xtreamRecent: [],
            playbackPositions: [],
            sourcePins: [],
            epgUrls: [],
        };
    }

    function xtreamEntry(
        manifest: PlaylistBackupManifestV1
    ): XtreamPlaylistBackupEntry {
        const entry = manifest.playlists.find(
            (item) => item.portalType === 'xtream'
        );
        if (!entry || entry.portalType !== 'xtream')
            throw new Error('Missing Xtream entry');
        return entry;
    }

    it('exports the backups with the connection and restores them', async () => {
        const state = seedState([
            'http://backup-1.example.com:8080',
            'http://backup-2.example.com',
        ]);
        const service = createPlaylistBackupService(
            createStatefulBackupCollaborators(state)
        );
        const backup = await service.exportBackup();
        expect(
            xtreamEntry(backup.manifest).connection.backupServerUrls
        ).toEqual([
            'http://backup-1.example.com:8080',
            'http://backup-2.example.com',
        ]);

        state.playlists[0] = { ...state.playlists[0], backupServerUrls: [] };
        expect((await service.importBackup(backup.json)).failed).toBe(0);
        expect(state.playlists[0].backupServerUrls).toEqual([
            'http://backup-1.example.com:8080',
            'http://backup-2.example.com',
        ]);
    });

    it('writes no backups for an account without any, and an archive without them restores none', async () => {
        const state = seedState();
        const service = createPlaylistBackupService(
            createStatefulBackupCollaborators(state)
        );
        const backup = await service.exportBackup();
        expect(xtreamEntry(backup.manifest).connection).not.toHaveProperty(
            'backupServerUrls'
        );

        state.playlists.length = 0;
        expect((await service.importBackup(backup.json)).failed).toBe(0);
        expect(state.playlists[0].backupServerUrls).toBeUndefined();
    });

    it('cleans the restored list: normalized, without the principal or doubles', async () => {
        const state = seedState(['http://backup.example.com']);
        const service = createPlaylistBackupService(
            createStatefulBackupCollaborators(state)
        );
        const backup = await service.exportBackup();
        const manifest = JSON.parse(backup.json) as PlaylistBackupManifestV1;
        xtreamEntry(manifest).connection.backupServerUrls = [
            'HTTP://BACKUP.example.com/',
            'http://portal.example.com',
            'http://backup.example.com',
        ];
        state.playlists[0] = { ...state.playlists[0], backupServerUrls: [] };

        expect(
            (await service.importBackup(JSON.stringify(manifest))).failed
        ).toBe(0);
        expect(state.playlists[0].backupServerUrls).toEqual([
            'http://backup.example.com',
        ]);
    });

    it.each([
        ['a string', 'http://backup.example.com'],
        ['a number in the list', ['http://backup.example.com', 42]],
    ])('rejects backups written as %s', async (_label, value) => {
        const state = seedState();
        const service = createPlaylistBackupService(
            createStatefulBackupCollaborators(state)
        );
        const backup = await service.exportBackup();
        const manifest = JSON.parse(backup.json) as PlaylistBackupManifestV1;
        (
            xtreamEntry(manifest).connection as unknown as Record<
                string,
                unknown
            >
        )['backupServerUrls'] = value;

        await expect(
            service.importBackup(JSON.stringify(manifest))
        ).rejects.toThrow('Xtream backup has invalid backup addresses.');
    });
});
