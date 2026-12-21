import { mkdirSync } from 'fs';
import { join } from 'path';
import { startDownload } from './downloads.e2e-support';
import { seedDownloadStyles } from './downloads-style.fixture';
import {
    addXtreamPortal,
    closeElectronApp,
    createMutableTextServer,
    expect,
    launchElectronApp,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import { openDownloads } from './workspace-bar.helpers';
import {
    chooseDownloadsTab,
    expectFilmFinishedOnDisk,
} from './downloads-disk.helpers';

// « Tester le débit » (choice C41 C, Hugo, 17 Nov 2026 at 11:12): always shown, with no warning above it.
test('@downloads @electron always shows Test speed and runs it through the main process', async ({
    dataDir,
}) => {
    test.setTimeout(120000);
    const app = await launchElectronApp(dataDir);
    try {
        await seedDownloadStyles(app);
        const page = app.mainWindow;
        const speedTest = page.getByTestId('downloads-speed-test');
        const run = page.getByTestId('downloads-speed-test-run');
        const label = page.getByTestId('downloads-speed-test-label');

        // Shown while a transfer runs (the seeded list has one downloading), with only its button.
        await expect(page.getByTestId('download-queue-item-1')).toBeVisible();
        await expect(run).toBeVisible();
        await expect(run).toBeEnabled();
        // T15: the old Aurora's bolt before the words, nothing under them.
        await expect(label).toHaveText('Test speed');
        // The registry draws it (C99 A: no icon font, so no ligature text).
        await expect(run.locator('mat-icon')).toHaveAttribute(
            'data-mat-icon-name',
            'bolt'
        );
        await expect(run.locator('mat-icon > svg')).toHaveCount(1);
        await expect(speedTest.locator('.speed-test__result')).toHaveText('');

        // The real handler, through the preload, on this profile's empty database: nothing to test yet.
        await run.click();
        await expect(
            page.getByTestId('downloads-speed-test-nothing')
        ).toHaveText('Download a film from this account first');

        // A measured result, from the main process.
        await app.electronApp.evaluate(({ ipcMain }) => {
            ipcMain.removeHandler('DOWNLOADS_SPEED_TEST');
            ipcMain.handle('DOWNLOADS_SPEED_TEST', () => ({
                ok: true,
                bytes: 20 * 1024 * 1024,
                seconds: 2,
                samples: [9_500_000, 11_000_000, 10_500_000, 10_000_000],
                server: 'speed.mock.test',
            }));
        });
        await run.click();
        await expect(
            page.getByTestId('downloads-speed-test-rate')
        ).toContainText('Mb/s');
        await expect(
            page.getByTestId('downloads-speed-test-detail')
        ).toContainText('in 2 s · server: speed.mock.test');
        await expect(
            page.getByTestId('downloads-speed-test-nothing')
        ).toHaveCount(0);
        await expect(run).toBeEnabled();
    } finally {
        await closeElectronApp(app);
    }
});

// The same button on a real film (point 4 of the plan, 20 Nov 2026): a film
// downloaded from a local server, then « Test speed » reads its address again
// through the real main-process handler — nothing stands in for it.
test('@downloads @electron tests the speed on the last film downloaded', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(180000);
    await resetMockServers(request, ['xtream']);
    const film = await createMutableTextServer('F'.repeat(256 * 1024), {
        contentType: 'video/mp4',
        resourcePath: '/media/speed-film.mp4',
    });
    const app = await launchElectronApp(dataDir);
    try {
        const page = app.mainWindow;
        await addXtreamPortal(page, {
            name: 'Speed Source',
            username: 'multisrc1',
            password: 'multisrc1',
        });
        await waitForXtreamWorkspaceReady(page);
        const playlists = await page.evaluate(
            async () => (await window.electron?.dbGetAppPlaylistMetas?.()) ?? []
        );
        const playlistId =
            playlists.find((entry) => entry.title === 'Speed Source')?._id ??
            '';
        expect(playlistId).not.toBe('');
        // A download folder is authorized by the native dialog first
        // (IPTVnator's guard; `library.e2e.ts` does the same).
        const downloadFolder = join(dataDir, 'e2e-speed-test');
        mkdirSync(downloadFolder, { recursive: true });
        await openDownloads(page);
        await app.electronApp.evaluate(({ dialog }, folder) => {
            dialog.showOpenDialog = async () =>
                ({
                    canceled: false,
                    filePaths: [folder],
                }) as Awaited<ReturnType<typeof dialog.showOpenDialog>>;
        }, downloadFolder);
        await page.getByRole('button', { name: 'Change Folder' }).click();
        await expect(page.getByTestId('downloads-folder')).toContainText(
            'e2e-speed-test'
        );

        const id = await startDownload(page, {
            downloadFolder,
            url: film.resourceUrl,
            playlistId,
            xtreamId: 8301,
            contentType: 'vod',
            title: 'Speed Test Film',
        });
        // The film finished: on « Sur le disque »; « Test speed » lives on
        // « En cours ».
        await expectFilmFinishedOnDisk(page, playlistId, id);
        await chooseDownloadsTab(page, 'active');

        await page.getByTestId('downloads-speed-test-run').click();
        await expect(
            page.getByTestId('downloads-speed-test-rate')
        ).toContainText('Mb/s', { timeout: 30_000 });
        await expect(
            page.getByTestId('downloads-speed-test-detail')
        ).toContainText(`server: ${new URL(film.resourceUrl).host}`);
        await expect(
            page.getByTestId('downloads-speed-test-nothing')
        ).toHaveCount(0);
    } finally {
        await closeElectronApp(app);
        await film.close();
    }
});
