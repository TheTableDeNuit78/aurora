import type { Page } from '@playwright/test';
import type { ElectronDownloadItem } from '@iptvnator/shared/interfaces';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
    type LaunchedElectronApp,
} from './electron-test-fixtures';
import { navigateWithinWorkspace } from './workspace-route.e2e-support';

// ---------------------------------------------------------------------------
// 4-26 (idea 6; Hugo, 9 Dec 2026 at 20:50: « Sans internet (ou fournisseur en
// panne), une rangée en tête de l'Accueil montre ce qui est téléchargé, et le
// catalogue se recharge seul quand internet revient. »). The PC without any
// network: « Watch without internet » heads the home page with the finished
// downloads whose file is there, the newest first; one click plays the file
// in the app's own player, on its offline sheet (idea 130: the main process's
// DOWNLOADS_OPEN_FILE_HERE), « Back » closes it, then comes home; the network
// back, the rail goes.
// ---------------------------------------------------------------------------

const film: ElectronDownloadItem = {
    id: 1,
    playlistId: 'offline-source',
    xtreamId: 1,
    contentType: 'vod',
    title: 'The Last Observatory',
    url: 'https://media.example.test/observatory.mp4',
    status: 'completed',
    fileAvailability: 'available',
    filePath: '/fictional/downloads/observatory.mp4',
    updatedAt: '2026-12-10T10:00:00.000Z',
};
const downloads: ElectronDownloadItem[] = [
    film,
    {
        ...film,
        id: 2,
        xtreamId: 2,
        title: 'City Lights',
        filePath: '/fictional/downloads/city-lights.mp4',
        updatedAt: '2026-12-12T10:00:00.000Z',
    },
    // Its file gone from the disk: never offered.
    {
        ...film,
        id: 3,
        xtreamId: 3,
        title: 'A Map of Quiet Places',
        fileAvailability: 'missing',
        filePath: '/fictional/downloads/quiet.mp4',
    },
    // Not finished: never offered.
    { ...film, id: 4, xtreamId: 4, title: 'Signal', status: 'downloading' },
];

/** The list the main process answers, and each file it is asked to play. */
async function serveDownloads(app: LaunchedElectronApp): Promise<void> {
    await app.electronApp.evaluate(
        ({ ipcMain }, { list }) => {
            const played: string[] = [];
            (globalThis as { __offlinePlayed?: string[] }).__offlinePlayed =
                played;
            ipcMain.removeHandler('DOWNLOADS_GET_LIST');
            ipcMain.handle('DOWNLOADS_GET_LIST', () => list);
            ipcMain.removeHandler('DOWNLOADS_OPEN_FILE_HERE');
            ipcMain.handle(
                'DOWNLOADS_OPEN_FILE_HERE',
                (_event, filePath: string) => {
                    played.push(filePath);
                    const film = `film/${'A'.repeat(24)}/film.mp4`;
                    return { success: true, url: `http://127.0.0.1:9/${film}` };
                }
            );
        },
        { list: downloads }
    );
}

const playedFiles = (app: LaunchedElectronApp) =>
    app.electronApp.evaluate(
        () =>
            (globalThis as { __offlinePlayed?: string[] }).__offlinePlayed ?? []
    );

/** Chromium's offline mode: the page sees it, `online` fires when it ends. */
async function setNetwork(page: Page, online: boolean): Promise<void> {
    await page.context().setOffline(!online);
    await expect.poll(() => page.evaluate(() => navigator.onLine)).toBe(online);
}

test('Aurora offline: the home page heads with what is downloaded, one click plays it, and it goes with the network back (4-26)', async ({
    dataDir,
    request: api,
}) => {
    test.setTimeout(240_000);
    await resetMockServers(api, ['xtream']);
    const app = await launchElectronApp(dataDir);
    const page = app.mainWindow;
    try {
        await serveDownloads(app);
        await page.setViewportSize({ width: 1600, height: 900 });
        // `nouveautes` dates its series in epoch seconds, as real panels do:
        // the home page has its two rows of new titles. The default mock's
        // YYYY-MM-DD series never count as added, one row is too few for the
        // fade-in delays below.
        await addXtreamPortal(page, {
            username: 'nouveautes',
            password: 'nouveautes',
        });
        await waitForXtreamWorkspaceReady(page);
        await navigateWithinWorkspace(page, '/workspace/dashboard');
        await expect(page.getByTestId('dashboard-page')).toBeVisible({
            timeout: 60_000,
        });
        for (const row of [
            'dashboard-xtream-recently-added-rail',
            'dashboard-xtream-recent-series-rail',
        ]) {
            await expect(page.getByTestId(row)).toBeVisible({
                timeout: 20_000,
            });
        }

        const offline = page.getByTestId('dashboard-offline');
        const cards = page.getByTestId('dashboard-offline-rail-card-link');
        // Online, every provider answering: no such rail.
        await expect(offline).toHaveCount(0);

        await setNetwork(page, false);
        await expect(offline).toBeVisible({ timeout: 30_000 });
        await expect(cards).toHaveCount(2);
        await expect(cards.nth(0)).toContainText('City Lights');
        await expect(cards.nth(1)).toContainText('The Last Observatory');
        await expect(page.getByTestId('dashboard-offline-note')).toHaveText(
            'The rest of Home comes back by itself as soon as the connection is back.'
        );
        // Heads the page: no showcase, no provider strip above it.
        await expect(page.locator('lib-dashboard-hero')).toHaveCount(0);
        await expect(page.getByTestId('dashboard-provider-notice')).toHaveCount(
            0
        );
        const top = await offline.evaluate(
            (rail) => rail.getBoundingClientRect().top
        );
        const rows = await page
            .locator('.rails-page > lib-dashboard-rail')
            .evaluateAll((list) =>
                list.map((row) => row.getBoundingClientRect().top)
            );
        for (const rowTop of rows) expect(rowTop).toBeGreaterThan(top);
        // 4-FONDU: without the showcase the rows still arrive 40 ms one
        // after the other, their places counted among the rows alone (once
        // counted with the heading and this rail, the first three came
        // together).
        const delays = await page
            .locator(
                '.rails-page > lib-dashboard-rail, .rails-page > lib-dashboard-rail-skeleton'
            )
            .evaluateAll((list) =>
                list.map((row) => getComputedStyle(row).animationDelay)
            );
        expect(delays.length).toBeGreaterThanOrEqual(2);
        const steps = ['-0.016s', '0.024s', '0.064s', '0.104s', '0.144s'];
        expect(delays).toEqual(
            delays.map((_, index) => steps[index] ?? '0.184s')
        );
        await page.screenshot({
            path: test.info().outputPath('accueil-hors-ligne.png'),
        });

        const url = page.url();
        const player = page.locator('app-portal-inline-player');
        // One level at a time, as on a film's own sheet: « Back » closes the
        // player and keeps the sheet, then comes home.
        const comeHome = async (sheet: string) => {
            const back = page.getByTestId('workspace-header-back');
            await back.click();
            await expect(player).toHaveCount(0);
            expect(page.url()).toContain(sheet);
            await back.click();
            await expect(cards).toHaveCount(2);
            expect(page.url()).toBe(url);
        };
        await cards.nth(0).click();
        await expect(player).toBeVisible();
        expect(page.url()).toContain('/workspace/downloads/2');
        await expect
            .poll(() => playedFiles(app))
            .toEqual(['/fictional/downloads/city-lights.mp4']);
        await comeHome('/workspace/downloads/2');
        // The keyboard too.
        await cards.nth(1).focus();
        await page.keyboard.press('Enter');
        await expect(player).toBeVisible();
        await expect
            .poll(() => playedFiles(app))
            .toEqual([
                '/fictional/downloads/city-lights.mp4',
                '/fictional/downloads/observatory.mp4',
            ]);
        await comeHome('/workspace/downloads/1');

        await setNetwork(page, true);
        await expect(offline).toHaveCount(0, { timeout: 30_000 });
    } finally {
        await setNetwork(page, true).catch(() => undefined);
        await closeElectronApp(app);
    }
});
