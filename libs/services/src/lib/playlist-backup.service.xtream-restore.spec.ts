import { DatabaseService } from './database-electron.service';
import { of } from 'rxjs';
import {
    Playlist,
    PlaylistBackupManifestV1,
    PLAYLIST_BACKUP_KIND,
    PLAYLIST_BACKUP_VERSION,
    XtreamPlaylistBackupEntry,
} from '@iptvnator/shared/interfaces';
import { createPlaylistBackupService } from './playlist-backup.service.test-helpers';
import {
    createRestoreCollaborators,
    createXtreamManifest,
} from './playlist-backup.xtream-fixtures';

/**
 * Regression coverage for issue #1017: hidden Xtream categories must be
 * exported with their xtream IDs and restored by exact ID match. The
 * original bug exported `xtreamId: undefined` (dropped by JSON.stringify)
 * and the restore comparison degraded to `undefined === undefined`, hiding
 * every category of the affected type.
 */
describe('PlaylistBackupService Xtream hidden categories (issue #1017)', () => {
    const electronWindow = window as unknown as { electron?: unknown };

    beforeEach(() => {
        electronWindow.electron = {};
    });

    afterEach(() => {
        delete electronWindow.electron;
        jest.restoreAllMocks();
        localStorage.clear();
    });

    it('restores activity under the source ID accepted after an inventory race', async () => {
        const collaborators = createRestoreCollaborators();
        collaborators.playlistsService.getAllData.mockReturnValue(of([]));
        collaborators.playlistsService.restorePlaylist.mockImplementation(
            (playlist: Playlist) => of({ ...playlist, _id: 'canonical' })
        );
        const service = createPlaylistBackupService(collaborators);
        const manifest = createXtreamManifest([]);
        const restoreFavorites = jest.fn(async () => undefined);
        const summary = await service.importBackup(
            JSON.stringify(manifest),
            restoreFavorites
        );
        expect(summary).toMatchObject({ merged: 1, failed: 0 });
        expect(restoreFavorites).toHaveBeenCalledWith(
            'canonical',
            manifest.playlists[0]
        );
        expect(
            collaborators.playlistsService.restorePlaylist
        ).toHaveBeenLastCalledWith(
            expect.objectContaining({ _id: 'canonical' })
        );
        expect(collaborators.pendingRestoreService.set).toHaveBeenCalledWith(
            'canonical',
            expect.any(Object)
        );
    });

    it('fails export rather than serializing unreadable recent history as empty', async () => {
        const collaborators = createRestoreCollaborators();
        const db = Object.assign(
            Object.create(DatabaseService.prototype),
            collaborators.databaseService,
            {
                getRecentItems: DatabaseService.prototype.getRecentItems,
            }
        );
        delete db.getRecentItemsOrThrow;
        electronWindow.electron = {
            dbGetRecentItems: jest
                .fn()
                .mockRejectedValue(new Error('read failed')),
        };
        jest.spyOn(console, 'error').mockImplementation();
        const service = createPlaylistBackupService({
            ...collaborators,
            databaseService: db,
        });
        await expect(service.exportBackup()).rejects.toThrow();
    });

    it.each([1, 2])(
        'retains pending restore when visibility write %s fails',
        async (failedCall) => {
            const collaborators = createRestoreCollaborators();
            collaborators.databaseService.updateCategoryVisibility.mockImplementation(
                async () => true
            );
            for (let i = 1; i < failedCall; i++) {
                collaborators.databaseService.updateCategoryVisibility.mockResolvedValueOnce(
                    true
                );
            }
            collaborators.databaseService.updateCategoryVisibility.mockResolvedValueOnce(
                false
            );
            const service = createPlaylistBackupService(collaborators);
            const summary = await service.importBackup(
                JSON.stringify(
                    createXtreamManifest([
                        { categoryType: 'live', xtreamId: 101 },
                    ])
                )
            );
            expect(summary.failed).toBe(1);
            expect(
                collaborators.pendingRestoreService.clear
            ).not.toHaveBeenCalled();
        }
    );

    it('exports hidden categories with their xtream IDs', async () => {
        const collaborators = createRestoreCollaborators();
        const service = createPlaylistBackupService({
            playlistsService: collaborators.playlistsService,
            databaseService: collaborators.databaseService,
        });

        const backup = await service.exportBackup();

        const entry = backup.manifest.playlists[0] as XtreamPlaylistBackupEntry;
        const expectedHiddenCategories = [
            { categoryType: 'live', xtreamId: 101 },
            { categoryType: 'movies', xtreamId: 201 },
        ];
        expect(entry.userState.hiddenCategories).toEqual(
            expectedHiddenCategories
        );

        // The IDs must survive JSON serialization; the original bug
        // exported `xtreamId: undefined`, which JSON.stringify drops.
        const serialized = JSON.parse(backup.json)
            .playlists[0] as XtreamPlaylistBackupEntry;
        expect(serialized.userState.hiddenCategories).toEqual(
            expectedHiddenCategories
        );
    });

    it('restores exactly the hidden categories referenced by the backup', async () => {
        const collaborators = createRestoreCollaborators();
        const service = createPlaylistBackupService(collaborators);

        const manifest = createXtreamManifest([
            { categoryType: 'live', xtreamId: 101 },
        ]);

        const summary = await service.importBackup(JSON.stringify(manifest));

        expect(summary).toEqual(
            expect.objectContaining({ merged: 1, failed: 0 })
        );
        // Per type: reset visibility, then hide only the matched rows.
        expect(
            collaborators.databaseService.updateCategoryVisibility
        ).toHaveBeenNthCalledWith(1, [11, 12], false);
        expect(
            collaborators.databaseService.updateCategoryVisibility
        ).toHaveBeenNthCalledWith(2, [11], true);
        expect(
            collaborators.databaseService.updateCategoryVisibility
        ).toHaveBeenNthCalledWith(3, [21], false);
        expect(
            collaborators.databaseService.updateCategoryVisibility
        ).toHaveBeenCalledTimes(3);
        expect(
            collaborators.pendingRestoreService.applyAndConsume
        ).toHaveBeenCalledWith(
            'xtream-1',
            expect.objectContaining({
                state: expect.objectContaining({
                    hiddenCategories: [{ categoryType: 'live', xtreamId: 101 }],
                }),
            }),
            expect.any(Function)
        );
        expect(collaborators.pendingRestoreService.clear).toHaveBeenCalledWith(
            'xtream-1',
            expect.objectContaining({
                hiddenCategories: [{ categoryType: 'live', xtreamId: 101 }],
            })
        );
    });

    // The parental lock left Aurora (Hugo, 17 Nov 2026 at 03:19): an older
    // backup's lock list, even a damaged one, is ignored and asks no PIN.
    it('ignores the lock list of an older backup, even a damaged one', async () => {
        const collaborators = createRestoreCollaborators();
        const service = createPlaylistBackupService(collaborators);
        const manifest = createXtreamManifest([]);
        (
            manifest.playlists[0].userState as { lockedCategories?: unknown }
        ).lockedCategories = [{}];

        const summary = await service.importBackup(JSON.stringify(manifest));

        expect(summary).toMatchObject({ failed: 0 });
        expect(summary.errors).toEqual([]);
    });

    it('rejects entries with missing user-state collections instead of wiping user data', async () => {
        const collaborators = createRestoreCollaborators();
        const service = createPlaylistBackupService(collaborators);

        // A damaged or hand-edited manifest without userState must not be
        // treated as an authoritative "empty" state: the merge path would
        // unhide every category and delete favorites/recent/positions.
        const manifest = createXtreamManifest([]);
        delete (manifest.playlists[0] as unknown as { userState?: unknown })
            .userState;

        await expect(
            service.importBackup(JSON.stringify(manifest))
        ).rejects.toThrow(/incomplete user state/);
        expect(
            collaborators.databaseService.updateCategoryVisibility
        ).not.toHaveBeenCalled();
        expect(
            collaborators.databaseService.restoreXtreamUserData
        ).not.toHaveBeenCalled();
    });

    it('ignores legacy hidden-category entries without an xtream ID instead of hiding everything', async () => {
        const collaborators = createRestoreCollaborators();
        const service = createPlaylistBackupService(collaborators);

        // Backups exported by builds affected by issue #1017 contain
        // hidden categories without any ID. Matching them must not
        // degrade to a type-only comparison that hides every category.
        const manifest = createXtreamManifest([
            { categoryType: 'live' },
            { categoryType: 'movies' },
        ]);

        const summary = await service.importBackup(JSON.stringify(manifest));

        expect(summary).toEqual(
            expect.objectContaining({ merged: 1, failed: 0 })
        );
        const hideCalls = (
            collaborators.databaseService.updateCategoryVisibility.mock
                .calls as unknown[][]
        ).filter(([, hidden]) => hidden === true);
        expect(hideCalls).toHaveLength(0);
        expect(collaborators.pendingRestoreService.set).toHaveBeenCalledWith(
            'xtream-1',
            expect.objectContaining({ hiddenCategories: [] })
        );
    });
});
