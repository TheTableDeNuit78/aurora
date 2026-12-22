import { mkdirSync } from 'fs';
import { join } from 'path';
import type { Page } from '@playwright/test';
import { HOSTED_SERVER_PORT } from '@iptvnator/shared/interfaces';
import { HOSTED_SERVER_PORT_LOCK } from './e2e-locks';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    openSettings,
    openSettingsSection,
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

// The phone server's fixed port: never two such e2e at once (e2e-locks.ts).
test.describe.configure({ lock: HOSTED_SERVER_PORT_LOCK });

/**
 * C226 b (Hugo, 30 Nov 2026 at 15:24: « Sinon B »): on a one-place plan the
 * provider keeps the most recent connection, so a channel and a download of
 * the same account cut each other — the image froze ~34 s in, twice out of
 * twice in the exe at 15:50-15:53. A start on such an account now pauses the
 * account's download, says so, and resumes it once the player is gone.
 * The mock's `plein:plein` has one place (aurora-scenarios.ts).
 */
const ONE_PLACE = { name: 'Une place', username: 'plein', password: 'plein' };

type ElectronApp = Awaited<ReturnType<typeof launchElectronApp>>;

async function downloadStatus(page: Page, id: number): Promise<string | null> {
    return page.evaluate(
        async (downloadId) =>
            ((await window.electron?.downloadsGetList?.()) ?? []).find(
                (item) => item.id === downloadId
            )?.status ?? null,
        id
    );
}

/**
 * The one-place account, then a slow download of it in a folder picked by
 * the UI (the main process only writes into a folder its native dialog gave,
 * as downloads.e2e.ts: the dialog is stubbed). Returns the download's id.
 */
async function downloadFromOnePlace(
    app: ElectronApp,
    dataDir: string,
    url: string,
    folderName: string
): Promise<number> {
    const page = app.mainWindow;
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
    const folder = join(dataDir, folderName);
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
        folderName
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
        { url, downloadFolder: folder, sourceId: playlistId }
    );
    expect(started?.error ?? null).toBeNull();
    const id = started?.id as number;
    expect(id).toEqual(expect.any(Number));
    await expect
        .poll(() => downloadStatus(page, id), { timeout: 20_000 })
        .toBe('downloading');
    return id;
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
        const id = await downloadFromOnePlace(
            app,
            dataDir,
            rangeServer.url,
            'e2e-c226'
        );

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

/**
 * 3R-T3-tel-pendant-telechargement: Hugo's phone, served by this PC (T3), is
 * a player of the account too. Its page tells the PC's server what it reads
 * (`aurora-playing-report.ts`, PUT /api/v1/aurora/playing, renewed every
 * 15 s); the PC pauses the account's download the same way, and resumes it
 * once the phone has stopped.
 */
test('@downloads @electron the phone reading on a one-place plan pauses the PC’s download of the account, which resumes once the phone stops (3R-T3)', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(150_000);
    await resetMockServers(request, ['xtream']);
    const rangeServer = await createThrottledRangeServer(1000);
    const app = await launchElectronApp(dataDir);
    const origin = `http://127.0.0.1:${HOSTED_SERVER_PORT}`;
    try {
        const page = app.mainWindow;
        const id = await downloadFromOnePlace(
            app,
            dataDir,
            rangeServer.url,
            'e2e-tel'
        );

        await openSettings(page);
        await openSettingsSection(page, 'server');
        await page.getByTestId('hosted-server-start').click();
        await expect(page.getByTestId('hosted-server-status')).toHaveText(
            'Server running'
        );
        const code = await page.evaluate(() =>
            (
                window as unknown as {
                    electron: { hostedServerAccessCode(): Promise<string> };
                }
            ).electron.hostedServerAccessCode()
        );
        const { instanceId } = await (
            await fetch(origin + '/api/v1/instance')
        ).json();
        const tell = (urls: string[]) =>
            fetch(origin + '/api/v1/aurora/playing', {
                method: 'PUT',
                headers: {
                    Authorization: `Bearer ${code}`,
                    'x-iptvnator-instance-id': instanceId,
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({ device: 'phone-e2e', urls }),
            });
        // A channel of the one-place account, read on the phone.
        const phoneStream = 'http://provider.test/live/plein/plein/1.ts';

        // The PC still downloads: nothing reads from the account yet.
        expect(await downloadStatus(page, id)).toBe('downloading');
        expect((await tell([phoneStream])).status).toBe(200);
        await expect(
            page.getByText('Download paused while you watch')
        ).toBeVisible({ timeout: 10_000 });
        await expect
            .poll(() => downloadStatus(page, id), { timeout: 15_000 })
            .toBe('paused');
        // The phone renews its word while it reads: the download stays
        // paused past the 20 s of a start that never reached a player.
        await page.waitForTimeout(12_000);
        expect((await tell([phoneStream])).status).toBe(200);
        await page.waitForTimeout(10_000);
        expect(await downloadStatus(page, id)).toBe('paused');

        // The phone stops: the download resumes by itself and finishes from
        // its partial file, by a Range request.
        expect((await tell([])).status).toBe(200);
        await expect
            .poll(() => downloadStatus(page, id), { timeout: 30_000 })
            .toBe('completed');
        expect(rangeServer.requests.some((entry) => entry.range)).toBe(true);
    } finally {
        await closeElectronApp(app);
        await rangeServer.close();
    }
});
