import {
    FirebaseBackupFileConnection,
    M3uPlaylistBackupEntry,
    PLAYLIST_BACKUP_KIND,
    PLAYLIST_BACKUP_VERSION,
    PlaylistBackupManifestV1,
} from '@iptvnator/shared/interfaces';
import { of } from 'rxjs';
import { createPlaylistBackupService } from './playlist-backup.service.test-helpers';

/**
 * 3R-SAUVEGARDE-FICHIER-FIREBASE (C384 b; Hugo, 7 Dec 2026 at 16:44: « Pas
 * de mot de passe sur le fichier. Je m'en fous. Juste qu'il exporte aussi le
 * mot de passe »): the backup file carries the Firebase connection Electron
 * gives, and a restore hands it back to Electron, once the accounts are
 * written. Electron checks it and decides (firebase-backup.events.spec.ts).
 */

type Bridge = NonNullable<typeof window.electron>;
type ExportPort = NonNullable<Bridge['firebaseBackupExportConnection']>;
type ImportPort = NonNullable<Bridge['firebaseBackupImportConnection']>;

const CONNECTION: FirebaseBackupFileConnection = {
    apiKey: 'AIza-essai',
    databaseUrl: 'https://aurora-essai.firebaseio.com',
    email: 'essai@example.test',
    session: {
        uid: 'uid-essai',
        email: 'essai@example.test',
        idToken: 'id-token-essai',
        refreshToken: 'refresh-token-essai',
        expiresAt: 1_800_000_000_000,
    },
    key: Buffer.alloc(32, 7).toString('base64'),
};

const ENTRY: M3uPlaylistBackupEntry = {
    portalType: 'm3u',
    exportedId: 'exported-m3u',
    title: 'Liste',
    autoRefresh: false,
    source: {
        kind: 'text',
        rawM3u: '#EXTM3U\n#EXTINF:-1,Une\nhttps://streams.example.com/une.m3u8',
    },
    userState: { favorites: [], recentlyViewed: [], hiddenGroupTitles: [] },
};

function fileWith(extra: Partial<PlaylistBackupManifestV1>): string {
    const manifest: PlaylistBackupManifestV1 = {
        kind: PLAYLIST_BACKUP_KIND,
        version: PLAYLIST_BACKUP_VERSION,
        exportedAt: '2026-12-07T18:00:00.000Z',
        includeSecrets: true,
        playlists: [ENTRY],
        ...extra,
    };
    return JSON.stringify(manifest);
}

describe('PlaylistBackupService — the Firebase connection in the file', () => {
    const electronWindow = window as unknown as { electron?: unknown };
    let exportPort: jest.Mock<ReturnType<ExportPort>, Parameters<ExportPort>>;
    let importPort: jest.Mock<ReturnType<ImportPort>, Parameters<ImportPort>>;
    let steps: string[];

    function bridge(): void {
        electronWindow.electron = {
            firebaseBackupExportConnection: exportPort,
            firebaseBackupImportConnection: importPort,
        };
    }

    /** A service whose saved accounts are noted in `steps`. */
    function service() {
        return createPlaylistBackupService({
            playlistsService: {
                getAllData: jest.fn(() => of([])),
                restorePlaylist: jest.fn((playlist: { title: string }) => {
                    steps.push(`account:${playlist.title}`);
                    return of(playlist);
                }),
                handlePlaylistParsing: jest.fn(
                    (_kind: string, _raw: string, title: string) => ({
                        _id: 'generated-id',
                        title,
                        filename: title,
                        count: 1,
                        playlist: { header: { raw: '#EXTM3U' }, items: [] },
                        importDate: '2026-12-07T18:00:00.000Z',
                        lastUsage: '2026-12-07T18:00:00.000Z',
                        favorites: [],
                        autoRefresh: false,
                    })
                ),
            },
        });
    }

    beforeEach(() => {
        steps = [];
        exportPort = jest.fn<ReturnType<ExportPort>, Parameters<ExportPort>>(
            async () => CONNECTION
        );
        importPort = jest.fn<ReturnType<ImportPort>, Parameters<ImportPort>>(
            async () => {
                steps.push('firebase');
                return 'restored';
            }
        );
        bridge();
    });

    afterEach(() => {
        delete electronWindow.electron;
        jest.restoreAllMocks();
    });

    it('writes the connection Electron gives, and a restore gives it back after the accounts', async () => {
        const exported = await service().exportBackup();
        expect(exportPort).toHaveBeenCalledTimes(1);
        expect(exported.manifest.firebase).toEqual(CONNECTION);
        expect(JSON.parse(exported.json).firebase).toEqual(CONNECTION);

        const file = fileWith({ firebase: JSON.parse(exported.json).firebase });
        const summary = await service().importBackup(file);

        expect(summary).toMatchObject({ imported: 1, failed: 0, errors: [] });
        expect(importPort).toHaveBeenCalledTimes(1);
        expect(importPort).toHaveBeenCalledWith(CONNECTION);
        expect(steps).toEqual(['account:Liste', 'firebase']);
    });

    it('writes none when Electron has none, fails, or there is no Electron', async () => {
        exportPort.mockResolvedValueOnce(null);
        expect((await service().exportBackup()).manifest).not.toHaveProperty(
            'firebase'
        );
        exportPort.mockRejectedValueOnce(new Error('ipc closed'));
        const failed = await service().exportBackup();
        expect(failed.manifest).not.toHaveProperty('firebase');
        expect(failed.json).not.toContain('"firebase"');

        delete electronWindow.electron;
        const web = createPlaylistBackupService({
            pwaXtream: { ready: jest.fn().mockResolvedValue(undefined) },
        });
        expect((await web.exportBackup()).manifest).not.toHaveProperty(
            'firebase'
        );
    });

    it('asks Electron nothing for a file without a connection, or with one that is no object', async () => {
        for (const extra of [{}, { firebase: 'texte' }, { firebase: null }]) {
            const summary = await service().importBackup(
                fileWith(extra as Partial<PlaylistBackupManifestV1>)
            );
            expect(summary.errors).toEqual([]);
        }
        expect(importPort).not.toHaveBeenCalled();
    });

    it("3R-FIREBASE-COMPTE-ENVOI-AUTO-F1: the summary says what Electron did with the file's connection; nothing when the file had none", async () => {
        for (const answer of [
            'restored',
            'kept',
            'invalid',
            'failed',
        ] as const) {
            importPort.mockResolvedValueOnce(answer);
            const summary = await service().importBackup(
                fileWith({ firebase: CONNECTION })
            );
            expect(summary.firebase).toBe(answer);
        }
        // Electron's call broke: nothing written on this PC.
        importPort.mockRejectedValueOnce(new Error('ipc closed'));
        expect(
            (await service().importBackup(fileWith({ firebase: CONNECTION })))
                .firebase
        ).toBe('failed');
        // No connection in the file: the summary has no such field.
        expect(await service().importBackup(fileWith({}))).not.toHaveProperty(
            'firebase'
        );
    });

    it('a failure of Electron leaves the rest of the restore as it is', async () => {
        importPort.mockRejectedValueOnce(new Error('ipc closed'));
        const summary = await service().importBackup(
            fileWith({ firebase: CONNECTION })
        );
        expect(summary).toMatchObject({ imported: 1, failed: 0, errors: [] });

        // An older Electron, without the port: nothing thrown either.
        electronWindow.electron = {};
        const older = await service().importBackup(
            fileWith({ firebase: CONNECTION })
        );
        expect(older).toMatchObject({ imported: 1, failed: 0, errors: [] });
        expect(steps).toEqual(['account:Liste', 'account:Liste']);
    });
});
