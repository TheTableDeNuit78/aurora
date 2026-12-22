import type { Locator, Page } from '@playwright/test';
import {
    closeElectronApp,
    createMutableTextServer,
    expect,
    importM3uPlaylistFromUrl,
    openSourceEditor,
    openSources,
    restartElectronApp,
    refreshSource,
    saveSourceDialog,
    sourceRowByTitle,
    test,
    updateSourceDialog,
    waitForM3uCatalog,
    m3uChannels,
} from './electron-test-fixtures';

import { titledName } from './accessible-names';
import {
    holdNextPlaylistWrite,
    launchElectronWithWriteGate,
} from './playlist-refresh-write-gate';

const autoRefreshSourceName = 'auto-refresh-source.m3u';
/** No User-Agent asked: any request gets it. */
const plainSourceName = 'auto-refresh-plain.m3u';

function buildAutoRefreshM3u(channelName: string): string {
    return `#EXTM3U
#EXTINF:-1 group-title="News",${channelName}
https://streams.example.test/${channelName.toLowerCase().replace(/\s+/g, '-')}.m3u8
`;
}

function snackBarLabel(page: Page, text: string): Locator {
    return page
        .locator('.mat-mdc-snack-bar-label')
        .filter({ hasText: text })
        .last();
}

async function openAutoRefreshPlaylistCatalog(
    page: Page,
    sourceName = autoRefreshSourceName
): Promise<void> {
    await openSources(page);
    await sourceRowByTitle(page, sourceName)
        .first()
        .getByRole('button', { name: titledName(sourceName) })
        .click();
    await waitForM3uCatalog(page);
}

test.describe('Electron startup playlist auto-refresh', () => {
    test('imports a protected URL with User-Agent, reuses it for manual and startup refresh, and reports failed playlists instead of an unconditional success toast', async ({
        dataDir,
    }) => {
        test.setTimeout(120_000);
        const userAgent = 'IPTVnator-Test/1.0';
        const urlServer = await createMutableTextServer(
            buildAutoRefreshM3u('Original UA Channel'),
            {
                resourcePath: `/${autoRefreshSourceName}`,
                requiredUserAgent: userAgent,
            }
        );
        const plainServer = await createMutableTextServer(
            buildAutoRefreshM3u('Original Auto Channel'),
            {
                contentType: 'application/vnd.apple.mpegurl',
                resourcePath: `/${plainSourceName}`,
            }
        );
        const app = await launchElectronWithWriteGate(dataDir);
        try {
            expect((await fetch(urlServer.resourceUrl)).status).toBe(403);
            await importM3uPlaylistFromUrl(
                app.mainWindow,
                urlServer.resourceUrl,
                `  ${userAgent}  `
            );
            await openSources(app.mainWindow);
            const dialog = await openSourceEditor(
                app.mainWindow,
                autoRefreshSourceName
            );
            await expect(
                dialog.getByRole('textbox', { name: 'User agent', exact: true })
            ).toHaveValue(userAgent);
            await updateSourceDialog(dialog, { autoRefresh: true });
            await saveSourceDialog(app.mainWindow, dialog);

            urlServer.setBody(buildAutoRefreshM3u('Manual UA Channel'));
            await refreshSource(app.mainWindow, autoRefreshSourceName);
            await openAutoRefreshPlaylistCatalog(app.mainWindow);
            await expect(
                m3uChannels(app.mainWindow).filter({
                    hasText: 'Manual UA Channel',
                })
            ).toHaveCount(1);

            // A refresh result must keep the in-memory default as well as SQLite metadata.
            await openSources(app.mainWindow);
            urlServer.setBody(buildAutoRefreshM3u('Second UA Channel'));
            const writeGate = await holdNextPlaylistWrite(app);
            await refreshSource(app.mainWindow, autoRefreshSourceName);
            await writeGate.waitUntilHeld();
            // Open the catalog while its refreshed payload is still being saved.
            // Waiting for idle here would hide a real route/persistence race.
            await sourceRowByTitle(app.mainWindow, autoRefreshSourceName)
                .first()
                .click();
            await app.mainWindow.waitForURL(/\/workspace\/playlists\/.+\/all$/);
            await writeGate.release();
            await waitForM3uCatalog(app.mainWindow);
            await expect(
                m3uChannels(app.mainWindow).filter({
                    hasText: 'Second UA Channel',
                })
            ).toHaveCount(1);

            await importM3uPlaylistFromUrl(
                app.mainWindow,
                plainServer.resourceUrl
            );
            await openSources(app.mainWindow);
            const plainDialog = await openSourceEditor(
                app.mainWindow,
                plainSourceName
            );
            await updateSourceDialog(plainDialog, { autoRefresh: true });
            await saveSourceDialog(app.mainWindow, plainDialog);

            // Reachable sources: the startup run really refreshes both.
            // Asserted through the persisted catalog rather than the 2s success
            // toast, which is too short-lived to poll for reliably.
            urlServer.setBody(buildAutoRefreshM3u('Startup UA Channel'));
            plainServer.setBody(buildAutoRefreshM3u('Refreshed Auto Channel'));
            const restarted = await restartElectronApp(app, dataDir);
            app.electronApp = restarted.electronApp;
            app.mainWindow = restarted.mainWindow;
            await openAutoRefreshPlaylistCatalog(app.mainWindow);
            await expect(
                m3uChannels(app.mainWindow).filter({
                    hasText: 'Startup UA Channel',
                })
            ).toHaveCount(1);
            await openSources(app.mainWindow);
            const savedDialog = await openSourceEditor(
                app.mainWindow,
                autoRefreshSourceName
            );
            await expect(
                savedDialog.getByRole('textbox', {
                    name: 'User agent',
                    exact: true,
                })
            ).toHaveValue(userAgent);
            await app.mainWindow.keyboard.press('Escape');
            await expect(savedDialog).toBeHidden();

            await openAutoRefreshPlaylistCatalog(
                app.mainWindow,
                plainSourceName
            );
            await expect(
                m3uChannels(app.mainWindow).filter({
                    hasText: 'Refreshed Auto Channel',
                })
            ).toHaveCount(1);

            // Unreachable source: the backend drops the playlist from its
            // result, so the startup toast must say so instead of claiming
            // everything was updated.
            await urlServer.close();
            await plainServer.close();

            const failedRestart = await restartElectronApp(app, dataDir);
            app.electronApp = failedRestart.electronApp;
            app.mainWindow = failedRestart.mainWindow;

            await expect(
                snackBarLabel(app.mainWindow, 'Playlist auto-refresh failed')
            ).toBeVisible({ timeout: 30000 });
            await expect(
                app.mainWindow.locator('.mat-mdc-snack-bar-label').filter({
                    hasText: 'The playlists were successfully updated',
                })
            ).toHaveCount(0);

            // A failed refresh must not wipe the previously imported channels.
            await openAutoRefreshPlaylistCatalog(
                app.mainWindow,
                plainSourceName
            );
            await expect(
                m3uChannels(app.mainWindow).filter({
                    hasText: 'Refreshed Auto Channel',
                })
            ).toHaveCount(1);
        } finally {
            await closeElectronApp(app);
            // The test closes both servers mid-run to make the sources
            // unreachable; a second close rejects with ERR_SERVER_NOT_RUNNING.
            await urlServer.close().catch(() => undefined);
            await plainServer.close().catch(() => undefined);
        }
    });
});
