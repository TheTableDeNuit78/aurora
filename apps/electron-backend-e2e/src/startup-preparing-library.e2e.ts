import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    test,
    expect,
    LaunchedElectronApp,
    launchElectronApp,
    closeElectronApp,
    electronMainPath,
    goToDashboard,
    openSources,
    openSettings,
    openSettingsSection,
} from './electron-test-fixtures';
import { reloadFromMainProcess } from './renderer-reload.support';

type StartupHooks = typeof globalThis & {
    __failPlaylistReads: boolean;
    __holdReconciliation: boolean;
    __releaseReconciliation?: () => void;
};

/**
 * Launches the app with its source reads failing from the first one. The test
 * then lets them pass, and holds the reconciliation of the guide's sources,
 * which the startup waits for. The app's own handlers answer the rest.
 */
function launchWithFailingSources(
    dataDir: string
): Promise<LaunchedElectronApp> {
    const entryPoint = join(dataDir, 'startup-faults.cjs');
    writeFileSync(
        entryPoint,
        `const { ipcMain } = require('electron');
globalThis.__failPlaylistReads = true;
globalThis.__holdReconciliation = false;
const handle = ipcMain.handle.bind(ipcMain);
ipcMain.handle = (channel, handler) => handle(channel, async (...args) => {
    if (channel === 'DB_GET_APP_PLAYLIST_METAS' && globalThis.__failPlaylistReads) throw new Error('Synthetic playlist read failure');
    if (channel === 'EPG_RECONCILE_SOURCES' && globalThis.__holdReconciliation) await new Promise((resolve) => { globalThis.__releaseReconciliation = resolve; });
    return handler(...args);
});
require(${JSON.stringify(electronMainPath)});`
    );
    return launchElectronApp(dataDir, { entryPoint });
}

async function failPlaylistReads(app: LaunchedElectronApp, fail: boolean) {
    await app.electronApp.evaluate((_electron, fail) => {
        (globalThis as StartupHooks).__failPlaylistReads = fail;
    }, fail);
}

async function holdReconciliation(app: LaunchedElectronApp) {
    await app.electronApp.evaluate(() => {
        const hooks = globalThis as StartupHooks;
        hooks.__holdReconciliation = true;
        delete hooks.__releaseReconciliation;
    });
}

async function waitUntilReconciliationIsHeld(app: LaunchedElectronApp) {
    await expect
        .poll(() =>
            app.electronApp.evaluate(
                () =>
                    typeof (globalThis as StartupHooks).__releaseReconciliation
            )
        )
        .toBe('function');
}

async function releaseReconciliation(app: LaunchedElectronApp) {
    await app.electronApp.evaluate(() => {
        const hooks = globalThis as StartupHooks;
        hooks.__holdReconciliation = false;
        hooks.__releaseReconciliation?.();
    });
}

// 3O-CHASSE-DEMARRAGE-FONDUS-F4: the two launches of « keeps startup
// actionable after declining recovery » (the reads that fail, the guide that
// waits) in one, every check of the startup screen kept. The import and the
// recovery of an IPTVnator v0.19 profile, the rest of the former
// legacy-playlist-migration.e2e.ts, only ever ran under E2E fixtures: Aurora
// never looks for one (`legacyProfileRoot`, aurora-profile.ts).
test('keeps startup actionable when the sources cannot be read, then while the library is prepared', async ({
    dataDir,
}, testInfo) => {
    const app = await launchWithFailingSources(dataDir);
    const page = app.mainWindow;
    const startup = page.locator('app-startup-status section');
    const currentSource = page.getByText('Current synthetic source', {
        exact: true,
    });
    try {
        await test.step('says the sources could not be loaded, and Retry waits for the guide', async () => {
            await expect(startup).toHaveCSS('app-region', 'drag');
            await expect(page.getByRole('alert')).toContainText(
                'Your sources could not be loaded'
            );
            const retry = startup.getByRole('button', {
                name: 'Retry',
                exact: true,
            });
            await expect(retry).toHaveCSS('app-region', 'no-drag');
            // Written past the failing read: what Retry must find.
            await page.evaluate(() =>
                window.electron.dbUpsertAppPlaylist({
                    _id: 'current',
                    title: 'Current synthetic source',
                    count: 1,
                    playlist: {
                        header: { raw: '#EXTM3U' },
                        items: [
                            {
                                id: 'synthetic-channel',
                                raw: '#EXTINF:-1,Synthetic channel\nhttps://channel.invalid/live',
                                name: 'Synthetic channel',
                                url: 'https://channel.invalid/live',
                                group: { title: 'Test' },
                            },
                        ],
                    },
                    importDate: '2026-01-01',
                    lastUsage: '2026-01-01',
                    autoRefresh: false,
                })
            );
            await failPlaylistReads(app, false);
            await holdReconciliation(app);
            await retry.click();
            // Metadata is readable again, but startup must still wait for the
            // reconciliation that failed during settings load.
            await waitUntilReconciliationIsHeld(app);
            await expect(startup).toHaveAttribute('role', 'status');
            await releaseReconciliation(app);
            await openSources(page);
            await expect(currentSource).toBeVisible();
            await expect(startup).toHaveCount(0);
        });

        // The same failure after a real backup import clears a loaded store.
        await test.step('keeps Settings usable when the sources fail after a backup import', async () => {
            const backupPath = join(dataDir, 'startup-retry-backup.json');
            await app.electronApp.evaluate(({ dialog }, filePath) => {
                dialog.showSaveDialog = async () => ({
                    canceled: false,
                    filePath,
                });
            }, backupPath);
            await openSettings(page);
            await openSettingsSection(page, 'backup');
            const backup = page.locator('#backup');
            const exportButton = backup.getByRole('button', {
                name: 'Export',
                exact: true,
            });
            const importButton = backup.getByRole('button', {
                name: 'Import',
                exact: true,
            });
            await exportButton.click();
            await expect(
                page.getByText('Playlist backup exported.')
            ).toBeVisible();
            await failPlaylistReads(app, true);
            const chooser = page.waitForEvent('filechooser');
            await importButton.click();
            await (await chooser).setFiles(backupPath);
            // A reload failure keeps Settings usable; recovery no longer
            // covers this route with the full-window startup screen.
            const recovery = page.getByTestId('settings-library-unavailable');
            await expect(page.getByTestId('settings-container')).toBeVisible();
            await expect(recovery).toContainText(
                'Actions that use saved sources are unavailable'
            );
            await expect(importButton).toBeDisabled();
            await expect(exportButton).toBeDisabled();
            await failPlaylistReads(app, false);
            await recovery
                .getByRole('button', { name: 'Retry', exact: true })
                .click();
            await expect(recovery).toBeHidden();
            await openSources(page);
            await expect(currentSource).toBeVisible();
            // The import is over: a second copy of the account would stay.
            await expect
                .poll(() =>
                    page.evaluate(
                        async () =>
                            (await window.electron.dbGetAppPlaylists()).length
                    )
                )
                .toBe(1);
            await expect(startup).toHaveCount(0);
        });

        // A start of its own (a new document): it waits for the guide while
        // it reads its settings, not after a Retry.
        await test.step('draws « Preparing your library » until the guide is ready, narrow too', async () => {
            await goToDashboard(page);
            await holdReconciliation(app);
            await reloadFromMainProcess(app);
            await expect(startup).toHaveCSS('app-region', 'drag');
            await expect(page.locator('#initial-splash')).toHaveCount(0);
            await expect(
                page.locator('app-startup-status').getByRole('status')
            ).toContainText('Preparing your library');
            await waitUntilReconciliationIsHeld(app);
            await page.screenshot({
                path: testInfo.outputPath('startup-aurora.png'),
                animations: 'disabled',
            });
            await page.setViewportSize({ width: 480, height: 640 });
            await expect(page.locator('body')).toHaveJSProperty(
                'scrollWidth',
                480
            );
            await page.screenshot({
                path: testInfo.outputPath('startup-dark-narrow.png'),
                animations: 'disabled',
            });
            await page.setViewportSize({ width: 1280, height: 720 });
            await releaseReconciliation(app);
            await openSources(page);
            await expect(currentSource).toBeVisible();
            await expect(startup).toHaveCount(0);
        });
    } finally {
        await closeElectronApp(app);
    }
});
