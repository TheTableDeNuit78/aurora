import type { ElectronDownloadItem } from '@iptvnator/shared/interfaces';
import type { Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    openSettings,
    openSettingsSection,
    resetMockServers,
    saveSettings,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import { waitForSheetHeadSettled } from './support/sheet-head';

// PROVISIONAL, never committed (window 4, 25 Dec 2026): the two pictures of
// « Réessayer » on the PC, a film's sheet and an episode's row whose download
// failed. Their words are held by jest.

async function speakFrench(page: Page): Promise<void> {
    await openSettings(page);
    await openSettingsSection(page, 'general');
    await page.getByTestId('select-language').click();
    await page.getByTestId('fr').click();
    await saveSettings(page);
    await expect(page.locator('html')).toHaveAttribute('lang', 'fr');
}

/** The first card of the first category; its account, and its own number. */
async function openFirst(page: Page, tab: 'movies' | 'series') {
    await page.getByTestId(`bar-tab-${tab}`).click();
    await expect(page).toHaveURL(tab === 'movies' ? /\/vod/ : /\/series/);
    await page
        .locator('app-workspace-context-panel .category-item:visible')
        .first()
        .click();
    const card = page.locator('.category-content-layout mat-card').first();
    await expect(card).toBeVisible({ timeout: 20_000 });
    await card.click();
    await page.waitForURL(/\/xtreams\/[^/]+\/(vod|series)\/[^/]+\/\d+/);
    const [, playlistId, id] =
        /\/xtreams\/([^/]+)\/(?:vod|series)\/[^/]+\/(\d+)/.exec(page.url()) ??
        [];
    return { playlistId, id: Number(id) };
}

test('@electron photographs « Réessayer » on a film and on an episode whose download failed', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(180_000);
    await resetMockServers(request, ['xtream']);
    const app = await launchElectronApp(dataDir);
    const page = app.mainWindow;
    /** The downloads, as the main process says them. */
    const says = (rows: ElectronDownloadItem[]) =>
        app.electronApp.evaluate(({ BrowserWindow, ipcMain }, list) => {
            ipcMain.removeHandler('DOWNLOADS_GET_LIST');
            ipcMain.handle('DOWNLOADS_GET_LIST', () => list);
            for (const window of BrowserWindow.getAllWindows()) {
                window.webContents.send('DOWNLOADS_UPDATE_EVENT');
            }
        }, rows);
    const failed = {
        url: 'http://localhost/film.mkv',
        status: 'failed',
        fileAvailability: 'not-applicable',
        bytesDownloaded: 384 * 1024 * 1024,
        totalBytes: 1024 * 1024 * 1024,
        errorMessage: 'The connection was interrupted.',
    } as const;
    try {
        await page.setViewportSize({ width: 1600, height: 900 });
        await addXtreamPortal(page, {
            username: 'marketing',
            password: 'marketing',
        });
        await waitForXtreamWorkspaceReady(page);
        await speakFrench(page);

        const film = await openFirst(page, 'movies');
        await waitForSheetHeadSettled(page);
        const ofFilm = page.locator('[data-testid="vod-download-start"]');
        await expect(ofFilm).toBeVisible({ timeout: 20_000 });
        const filmRow: ElectronDownloadItem = {
            ...failed,
            id: 1,
            playlistId: film.playlistId,
            xtreamId: film.id,
            contentType: 'vod',
            title: 'Film',
        };
        await says([filmRow]);
        // The former words stay: the picture is taken all the same.
        await expect(ofFilm)
            .toHaveText(/Réessayer/, { timeout: 5_000 })
            .catch(() => undefined);
        const filmSays = (await ofFilm.innerText()).trim();
        await page.screenshot({
            animations: 'disabled',
            path: test.info().outputPath('reessayer-film.png'),
        });

        const series = await openFirst(page, 'series');
        const ofEpisode = page
            .locator('[data-test-id^="episode-download-"]')
            .first();
        await expect(ofEpisode).toBeAttached({ timeout: 20_000 });
        const episodeId = Number(
            (await ofEpisode.getAttribute('data-test-id'))?.split('-').pop()
        );
        await says([
            filmRow,
            {
                ...failed,
                id: 2,
                playlistId: series.playlistId,
                xtreamId: episodeId,
                contentType: 'episode',
                title: 'Episode',
            },
        ]);
        await expect(ofEpisode)
            .toHaveAttribute('aria-label', /^Réessayer/, { timeout: 5_000 })
            .catch(() => undefined);
        const episodeSays = await ofEpisode.getAttribute('aria-label');
        await ofEpisode.scrollIntoViewIfNeeded();
        await ofEpisode.hover();
        await expect(page.locator('.mat-mdc-tooltip')).toBeVisible();
        await page.screenshot({
            animations: 'disabled',
            path: test.info().outputPath('reessayer-episode.png'),
        });

        expect({ filmSays, episodeSays }).toEqual({
            filmSays: expect.stringMatching(/^Réessayer$/),
            episodeSays: expect.stringMatching(/^Réessayer ./),
        });
    } finally {
        await closeElectronApp(app);
    }
});
