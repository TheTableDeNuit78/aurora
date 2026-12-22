import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Locator, Page } from '@playwright/test';
import type { PlaylistBackupManifestV1 } from '@iptvnator/shared/interfaces';
import {
    addXtreamPortal,
    closeElectronApp,
    createMutableTextServer,
    deleteSource,
    expect,
    importM3uPlaylistFromUrl,
    launchElectronApp,
    openSettings,
    openSettingsSection,
    openSources,
    openWorkspaceSection,
    resetMockServers,
    restartElectronApp,
    test,
    waitForXtreamCatalog,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import { readVisibleSidebarCategories } from './sidebar-categories.e2e-support';
import { openAccountByTitle, sourceNamed } from './support/open-active-account';

/**
 * Full backup round-trip through the real UI, DB worker and IPC stack:
 * Preserve hidden categories, collections, positions and source pins through
 * an immediate re-export while catalog restoration is still pending, then
 * verify the restored database after reopening the portal. The category UI
 * assertions also guard #1017's missing provider category IDs.
 */
const KEEPER_LIST =
    '#EXTM3U\n#EXTINF:-1,Keeper Channel\nhttps://streams.example.test/keeper.m3u8\n';
test.describe('Electron playlist backup round-trip', () => {
    test('the only account deleted, then its backup taken back: it opens with its catalog, in the same session; pending backup state is preserved on re-export and restored after restart', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(240000);
        await resetMockServers(request, ['xtream']);
        const portalName = 'Backup Roundtrip Xtream';
        const sameSessionPath = join(dataDir, 'same-session-backup.json');
        const exportPath = join(dataDir, 'roundtrip-backup.json');
        const pendingExportPath = join(dataDir, 'pending-backup.json');
        const keeperList = await createMutableTextServer(KEEPER_LIST, {
            contentType: 'audio/x-mpegurl',
            resourcePath: '/keeper.m3u',
        });
        const app = await launchElectronApp(dataDir);

        try {
            // 3B-REPRISE-APRES-SUPPR (Hugo, 3 Dec 2026 at 19:25: « quand
            // j'importe ma save il remet mon compte mais je n'ai pas les
            // vitrines »): his own gesture, in one session — the only account
            // deleted, then its backup taken back. The account opens on its
            // own and its catalog imports; it used to open on « Something
            // went wrong », the root store still holding the deleted account
            // under the same id.
            const page = app.mainWindow;
            await addXtreamPortal(page, { name: portalName });
            await waitForXtreamWorkspaceReady(page);
            const playlistId = page.url().match(/xtreams\/([^/]+)/)?.[1] ?? '';
            expect(playlistId).not.toEqual('');
            const movieXtreamId = await page.evaluate(async (id) => {
                const [movie] = await window.electron.dbGetContent(id, 'movie');
                if (!movie) throw new Error('Mock catalog has no movie.');
                const results = await Promise.all([
                    window.electron.dbAddFavorite(movie.id, id),
                    window.electron.dbSavePlaybackPosition(id, {
                        contentXtreamId: movie.xtream_id,
                        contentType: 'vod',
                        positionSeconds: 321,
                        durationSeconds: 7200,
                    }),
                ]);
                if (results.some((result) => !result.success)) {
                    throw new Error('Seeding backup state through IPC failed.');
                }
                return movie.xtream_id;
            }, playlistId);

            await app.electronApp.evaluate(({ dialog: nativeDialog }, path) => {
                nativeDialog.showSaveDialog = async () => ({
                    canceled: false,
                    filePath: path,
                });
            }, sameSessionPath);
            await openSettings(page);
            await openSettingsSection(page, 'backup');
            const backupSection = page.locator('#backup');
            await backupSection
                .getByRole('button', { name: 'Export', exact: true })
                .click();
            await expect(
                page.getByText('Playlist backup exported.')
            ).toBeVisible({ timeout: 15000 });

            await openSources(page);
            await deleteSource(page, portalName);
            await expect(sourceNamed(page, portalName)).toHaveCount(0);
            await expect
                .poll(
                    () =>
                        page.evaluate(
                            async () =>
                                (await window.electron.dbGetAppPlaylistMetas())
                                    .length
                        ),
                    { timeout: 60000 }
                )
                .toBe(0);

            await openSettings(page);
            await openSettingsSection(page, 'backup');
            const sameSessionChooser = page.waitForEvent('filechooser');
            await backupSection
                .getByRole('button', { name: 'Import', exact: true })
                .click();
            await (await sameSessionChooser).setFiles(sameSessionPath);

            // The account opens on its own, its catalog imported, no error.
            await page.waitForURL(
                new RegExp(`/workspace/xtreams/${playlistId}/`),
                { timeout: 20000 }
            );
            await expect
                .poll(
                    () =>
                        page.evaluate(
                            (id) => window.electron.dbHasContent(id, 'movie'),
                            playlistId
                        ),
                    { timeout: 60000 }
                )
                .toBe(true);
            await expect(page.locator('app-playlist-error-view')).toHaveCount(
                0
            );
            // The pending restore lands once the catalog is in.
            await expect
                .poll(
                    () =>
                        page.evaluate(
                            async (id) =>
                                (
                                    await window.electron.dbGetAllPlaybackPositions(
                                        id
                                    )
                                ).length +
                                (await window.electron.dbGetFavorites(id))
                                    .length,
                            playlistId
                        ),
                    { timeout: 30000 }
                )
                .toBe(2);
            const restored = await page.evaluate(
                async (id) => ({
                    positions:
                        await window.electron.dbGetAllPlaybackPositions(id),
                    favorites: await window.electron.dbGetFavorites(id),
                }),
                playlistId
            );
            expect(restored.positions).toEqual([
                expect.objectContaining({
                    contentXtreamId: movieXtreamId,
                    positionSeconds: 321,
                }),
            ]);
            expect(restored.favorites.map((item) => item.xtream_id)).toEqual([
                movieXtreamId,
            ]);

            // The whole round trip, on this account taken back: its catalog
            // in, and nothing of that first restore left waiting.
            await waitForXtreamCatalog(page, { cached: true });
            await expect
                .poll(() =>
                    page.evaluate(
                        (id) => localStorage.getItem(`xtream-restore-${id}`),
                        playlistId
                    )
                )
                .toBeNull();
            await openWorkspaceSection(app.mainWindow, 'Live TV');
            await app.mainWindow.waitForURL(
                /\/workspace\/xtreams\/[^/]+\/live/
            );

            const targetCategory = await pickVisibleCategoryWithContent(
                app.mainWindow
            );

            let dialog = await openManageCategoriesDialog(app.mainWindow);
            await setManagedCategoryChecked(dialog, targetCategory.name, false);
            await dialog
                .getByRole('button', { name: 'Save', exact: true })
                .click();
            await app.mainWindow.waitForSelector('mat-dialog-container', {
                state: 'detached',
            });
            await expect(
                sidebarCategoryById(app.mainWindow, targetCategory.id)
            ).toHaveCount(0);

            // Seed realistic resume/collection state through the same IPC used
            // by playback. No player runs here to overwrite the saved position.
            // The same film: its favourite stays one, its place moves.
            const seed = { id: playlistId, xtreamId: movieXtreamId };
            await app.mainWindow.evaluate(async ({ id, xtreamId }) => {
                const movie = (
                    await window.electron.dbGetContent(id, 'movie')
                ).find((row) => row.xtream_id === xtreamId);
                if (!movie) throw new Error('Mock catalog has no movie.');
                const results = await Promise.all([
                    window.electron.dbAddFavorite(movie.id, id),
                    window.electron.dbAddRecentItem(movie.id, id),
                    window.electron.dbSavePlaybackPosition(id, {
                        contentXtreamId: movie.xtream_id,
                        contentType: 'vod',
                        positionSeconds: 123,
                        durationSeconds: 7200,
                    }),
                    window.electron.dbSetVodSourcePin({
                        matchKey: 'title:backup-roundtrip',
                        playlistId: id,
                        contentId: movie.xtream_id,
                        portalType: 'xtream',
                    }),
                ]);
                if (results.some((result) => !result.success)) {
                    throw new Error('Seeding backup state through IPC failed.');
                }
            }, seed);

            // Export through the real settings flow with the native save
            // dialog stubbed to a fixed path inside the test data dir.
            await app.electronApp.evaluate(({ dialog: nativeDialog }, path) => {
                nativeDialog.showSaveDialog = async () => ({
                    canceled: false,
                    filePath: path,
                });
            }, exportPath);

            await openSettings(app.mainWindow);
            await openSettingsSection(app.mainWindow, 'backup');
            await backupSection
                .getByRole('button', { name: 'Export', exact: true })
                .click();
            await expect(
                app.mainWindow.getByText('Playlist backup exported.')
            ).toBeVisible({ timeout: 15000 });

            // The exported manifest must reference hidden categories by
            // numeric xtream ID — the #1017 regression exported anonymous
            // { categoryType } entries.
            const manifest = JSON.parse(
                readFileSync(exportPath, 'utf-8')
            ) as PlaylistBackupManifestV1;
            const xtreamEntry = manifest.playlists.find(
                (entry) => entry.portalType === 'xtream'
            );
            const hiddenCategories =
                xtreamEntry?.userState?.hiddenCategories ?? [];
            expect(hiddenCategories.length).toBeGreaterThan(0);
            expect(
                hiddenCategories.every(
                    (hiddenCategory) =>
                        typeof hiddenCategory.xtreamId === 'number'
                )
            ).toBe(true);

            expect(xtreamEntry?.userState.favorites).toHaveLength(1);
            expect(xtreamEntry?.userState.recentlyViewed).toHaveLength(1);
            expect(xtreamEntry?.userState.sourcePins).toHaveLength(1);
            expect(xtreamEntry?.userState.playbackPositions).toEqual([
                expect.objectContaining({
                    contentXtreamId: movieXtreamId,
                    contentType: 'vod',
                    positionSeconds: 123,
                    durationSeconds: 7200,
                }),
            ]);

            // 3B-SAUVEGARDE-FICHIER: a restore on an installation left without
            // any source opens the account at once and imports its catalog
            // (above). This one is about the restore still pending:
            // another source stays, so nothing opens on its own.
            await importM3uPlaylistFromUrl(
                app.mainWindow,
                keeperList.resourceUrl
            );

            await openSources(app.mainWindow);
            await deleteSource(app.mainWindow, portalName);
            await expect(sourceNamed(app.mainWindow, portalName)).toHaveCount(
                0
            );

            // Import the exported file back through the settings flow; the
            // renderer opens a browser file chooser for it.
            await openSettings(app.mainWindow);
            await openSettingsSection(app.mainWindow, 'backup');
            const fileChooserPromise =
                app.mainWindow.waitForEvent('filechooser');
            await backupSection
                .getByRole('button', { name: 'Import', exact: true })
                .click();
            const fileChooser = await fileChooserPromise;
            await fileChooser.setFiles(exportPath);
            await expect(
                app.mainWindow.getByText(/Backup import finished: 1 imported/)
            ).toBeVisible({ timeout: 15000 });

            // No catalog has been opened since import. Verify this is a
            // genuinely pending restore, then export it again through the UI.
            const pendingBeforeExport = await app.mainWindow.evaluate(
                async (id) => ({
                    pending: localStorage.getItem(`xtream-restore-${id}`),
                    hasMovies: await window.electron.dbHasContent(id, 'movie'),
                    positions:
                        await window.electron.dbGetAllPlaybackPositions(id),
                }),
                playlistId
            );
            expect(pendingBeforeExport.pending).not.toBeNull();
            expect(pendingBeforeExport.hasMovies).toBe(false);
            expect(pendingBeforeExport.positions).toEqual([]);
            await app.electronApp.evaluate(({ dialog: nativeDialog }, path) => {
                nativeDialog.showSaveDialog = async () => ({
                    canceled: false,
                    filePath: path,
                });
            }, pendingExportPath);
            await backupSection
                .getByRole('button', { name: 'Export', exact: true })
                .click();
            await expect(
                app.mainWindow.getByText('Playlist backup exported.')
            ).toBeVisible({ timeout: 15000 });
            const pendingManifest = JSON.parse(
                readFileSync(pendingExportPath, 'utf-8')
            ) as PlaylistBackupManifestV1;
            const pendingEntry = pendingManifest.playlists.find(
                (entry) => entry.portalType === 'xtream'
            );
            expect(pendingEntry?.userState).toEqual(xtreamEntry?.userState);
            expect(
                await app.mainWindow.evaluate(
                    (id) => localStorage.getItem(`xtream-restore-${id}`),
                    playlistId
                )
            ).toEqual(pendingBeforeExport.pending);

            // Restart before opening the restored portal: the root-provided
            // XtreamStore still holds the deleted portal's in-memory state
            // under the same playlist id and would skip content
            // initialization in this session. A restart matches the primary
            // restore workflow (fresh install) and forces a real re-import.
            const restarted = await restartElectronApp(app, dataDir);
            app.electronApp = restarted.electronApp;
            app.mainWindow = restarted.mainWindow;

            // Opening the restored portal re-imports content from the mock
            // server; the pending restore state must hide the same category
            // again.
            await openAccountByTitle(app.mainWindow, portalName);
            await openWorkspaceSection(app.mainWindow, 'Live TV');
            await app.mainWindow.waitForURL(
                /\/workspace\/xtreams\/[^/]+\/live/
            );
            await expect(
                sidebarCategoryById(app.mainWindow, targetCategory.id)
            ).toHaveCount(0);

            // The restored hidden flag must live in the database itself,
            // not only in the rendered sidebar state.
            const restoredPlaylistId =
                app.mainWindow.url().match(/xtreams\/([^/]+)/)?.[1] ?? '';
            expect(restoredPlaylistId).not.toEqual('');
            const restoredDbRows = await app.mainWindow.evaluate(
                (playlistId) =>
                    (
                        window as unknown as {
                            electron: {
                                dbGetAllCategories: (
                                    id: string,
                                    type: string
                                ) => Promise<
                                    Array<{ name: string; hidden: boolean }>
                                >;
                            };
                        }
                    ).electron.dbGetAllCategories(playlistId, 'live'),
                restoredPlaylistId
            );
            expect(restoredDbRows.length).toBeGreaterThan(0);
            expect(
                restoredDbRows
                    .filter((row) => row.hidden)
                    .map((row) => row.name)
            ).toEqual([targetCategory.name]);

            const restoredState = await app.mainWindow.evaluate(
                async (id) => ({
                    positions:
                        await window.electron.dbGetAllPlaybackPositions(id),
                    favorites: await window.electron.dbGetFavorites(id),
                    recent: await window.electron.dbGetRecentItems(id),
                    pins: await window.electron.dbListVodSourcePins(id),
                    pending: localStorage.getItem(`xtream-restore-${id}`),
                }),
                restoredPlaylistId
            );
            expect(restoredState.positions).toEqual([
                expect.objectContaining({
                    contentXtreamId: movieXtreamId,
                    contentType: 'vod',
                    positionSeconds: 123,
                    durationSeconds: 7200,
                }),
            ]);
            expect(
                restoredState.favorites.map((item) => item.xtream_id)
            ).toEqual([movieXtreamId]);
            expect(restoredState.recent.map((item) => item.xtream_id)).toEqual([
                movieXtreamId,
            ]);
            expect(restoredState.pins).toEqual([
                expect.objectContaining({
                    matchKey: 'title:backup-roundtrip',
                    playlistId: restoredPlaylistId,
                    contentId: movieXtreamId,
                }),
            ]);
            expect(restoredState.pending).toBeNull();

            dialog = await openManageCategoriesDialog(app.mainWindow);
            await dialog
                .locator('input[type="search"]')
                .fill(targetCategory.name);
            const restoredRow = dialog.locator('.category-item').first();
            await expect(restoredRow).toBeVisible({ timeout: 15000 });
            await expect(
                restoredRow.locator('mat-checkbox input')
            ).not.toBeChecked();
        } finally {
            await closeElectronApp(app);
            await keeperList.close();
        }
    });
});

async function openManageCategoriesDialog(page: Page): Promise<Locator> {
    await page.getByRole('button', { name: 'Manage categories' }).click();
    const dialog = page.locator('mat-dialog-container').last();

    await expect(dialog).toBeVisible();
    await expect(dialog.locator('.category-item').first()).toBeVisible({
        timeout: 15000,
    });
    return dialog;
}

async function setManagedCategoryChecked(
    dialog: Locator,
    categoryName: string,
    shouldBeChecked: boolean
): Promise<void> {
    await dialog.locator('input[type="search"]').fill(categoryName);
    const row = dialog.locator('.category-item').first();
    await expect(row).toBeVisible({ timeout: 15000 });
    const checkbox = row.locator('mat-checkbox input');

    if (shouldBeChecked) {
        await checkbox.check();
        await expect(checkbox).toBeChecked();
    } else {
        await checkbox.uncheck();
        await expect(checkbox).not.toBeChecked();
    }
}

function sidebarCategoryById(page: Page, categoryId: string): Locator {
    return page.locator(
        `app-workspace-context-panel .category-item[data-category-id="${categoryId}"]`
    );
}

async function pickVisibleCategoryWithContent(
    page: Page
): Promise<{ id: string; name: string }> {
    let picked: { id: string; name: string } | null = null;

    await expect
        .poll(
            async () => {
                const category = (
                    await readVisibleSidebarCategories(page)
                ).find(
                    (candidate) =>
                        candidate.id &&
                        candidate.name &&
                        candidate.itemCount > 0
                );

                if (category) {
                    picked = { id: category.id, name: category.name };
                    return true;
                }

                picked = null;
                return false;
            },
            {
                message:
                    'No visible Xtream category with content was found in the sidebar.',
                timeout: 15000,
            }
        )
        .toBe(true);

    return picked!;
}
