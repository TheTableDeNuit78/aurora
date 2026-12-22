import { mkdirSync } from 'fs';
import { join } from 'path';
import type { Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import { createThrottledRangeServer } from './downloads.e2e-support';
import { enterAccount } from './support/open-active-account';
import { openDownloads } from './workspace-bar.helpers';
import {
    configureLiveFormat,
    liveChannels,
} from './xtream-live-format.fixture';

/**
 * C226 b (Hugo, 30 Nov 2026 at 15:24: « Sinon B »): on a one-place plan the
 * provider keeps the most recent connection, so a channel and a download of
 * the same account cut each other — the image froze ~34 s in, twice out of
 * twice in the exe at 15:50-15:53. A start on such an account now pauses the
 * account's download, says so, and resumes it once the player is gone.
 * The mock's `plein:plein` has one place (aurora-scenarios.ts).
 */
const ONE_PLACE = { name: 'Une place', username: 'plein', password: 'plein' };

async function downloadStatus(page: Page, id: number): Promise<string | null> {
    return page.evaluate(
        async (downloadId) =>
            ((await window.electron?.downloadsGetList?.()) ?? []).find(
                (item) => item.id === downloadId
            )?.status ?? null,
        id
    );
}

test('@downloads @electron a channel on a one-place plan pauses the account’s download, which resumes once the player is gone (C226 b)', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(150_000);
    await resetMockServers(request, ['xtream']);
    // 96 KiB at 2 KiB a second after the first 16: the transfer stays alive
    // ~40 s unless it is paused; a Range resume finishes at once.
    const rangeServer = await createThrottledRangeServer(1000);
    const app = await launchElectronApp(dataDir, {
        args: ['--autoplay-policy=no-user-gesture-required'],
    });
    try {
        const page = app.mainWindow;
        await configureLiveFormat(page, 'html5');
        await addXtreamPortal(page, ONE_PLACE);
        await waitForXtreamWorkspaceReady(page);

        const playlistId = await page.evaluate(
            async (title) =>
                ((await window.electron?.dbGetAppPlaylistMetas?.()) ?? []).find(
                    (entry) => entry.title === title
                )?._id ?? '',
            ONE_PLACE.name
        );
        expect(playlistId).not.toBe('');
        // The main process only writes into a folder its native dialog gave
        // (as downloads.e2e.ts): the dialog is stubbed, then picked by the UI.
        const folder = join(dataDir, 'e2e-c226');
        mkdirSync(folder, { recursive: true });
        await app.electronApp.evaluate(({ dialog }, picked) => {
            dialog.showOpenDialog = async () =>
                ({
                    canceled: false,
                    filePaths: [picked],
                }) as Awaited<ReturnType<typeof dialog.showOpenDialog>>;
        }, folder);
        await openDownloads(page);
        await page.getByRole('button', { name: 'Change Folder' }).click();
        await expect(page.getByTestId('downloads-folder')).toContainText(
            'e2e-c226'
        );
        const started = await page.evaluate(
            async ({ url, downloadFolder, sourceId }) =>
                window.electron?.downloadsStart?.({
                    playlistId: sourceId,
                    xtreamId: 7474,
                    contentType: 'vod',
                    title: 'E2E Film en cours',
                    url,
                    downloadFolder,
                }),
            {
                url: rangeServer.url,
                downloadFolder: folder,
                sourceId: playlistId,
            }
        );
        expect(started?.error ?? null).toBeNull();
        const id = started?.id as number;
        expect(id).toEqual(expect.any(Number));
        await expect
            .poll(() => downloadStatus(page, id), { timeout: 20_000 })
            .toBe('downloading');

        // A channel of the same account: the download is this app's own
        // place, so no sheet — unless the plan reads full, then « Lancer
        // quand même ». Either way, the start goes ahead.
        await enterAccount(page, { title: ONE_PLACE.name, tab: 'live' });
        await page.locator('.context-panel .category-item').first().click();
        await liveChannels(page).first().click();
        const sheet = page.locator('[data-test-id="account-full-sheet"]');
        const player = page.locator('app-web-player-view');
        await expect(sheet.or(player).first()).toBeVisible({
            timeout: 15_000,
        });
        if (await sheet.isVisible()) {
            await sheet.locator('[data-test-id="account-full-start"]').click();
        }
        await expect(player).toBeVisible({ timeout: 15_000 });

        // The download pauses, with one small word on the screen.
        await expect(
            page.getByText('Download paused while you watch')
        ).toBeVisible({ timeout: 10_000 });
        await expect
            .poll(() => downloadStatus(page, id), { timeout: 15_000 })
            .toBe('paused');
        // It stays paused while the channel plays, past the 20 s after which
        // a start that never reached the player gives the place back
        // (PLAYBACK_PAUSE_ARM_TIMEOUT_MS): the player's stream is seen.
        await page.waitForTimeout(21_000);
        expect(await downloadStatus(page, id)).toBe('paused');
        await expect(player).toBeVisible();

        // Leaving Direct closes the player: the download resumes by itself
        // and finishes from its partial file, by a Range request.
        await openDownloads(page);
        await expect(player).toHaveCount(0);
        await expect
            .poll(() => downloadStatus(page, id), { timeout: 30_000 })
            .toBe('completed');
        expect(rangeServer.requests.some((entry) => entry.range)).toBe(true);
    } finally {
        await closeElectronApp(app);
        await rangeServer.close();
    }
});
