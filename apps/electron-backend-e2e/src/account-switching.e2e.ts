import { Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronApp,
    defaultXtreamPassword,
    defaultXtreamUsername,
    expect,
    importM3uPlaylistFromNativeDialog,
    launchElectronApp,
    openSettings,
    openSourceEditor,
    openSources,
    openWorkspaceSection,
    resetMockServers,
    restartElectronApp,
    saveSettings,
    saveSourceDialog,
    sourceRowByTitle,
    test,
    updateSourceDialog,
    waitForDbOperationEvent,
    waitForM3uCatalog,
    waitForXtreamCatalog,
    writeTemporaryM3uFile,
    xtreamMockServer,
} from './electron-test-fixtures';
import { enterAccount, openM3uPlaylists } from './support/open-active-account';

/**
 * Changing the source while one works. Until R3 (C206 a, Hugo, 29 Nov 2026 at
 * 20:15) this was done in IPTVnator's switcher (`playlist-switcher.e2e.ts`);
 * the switcher is gone, so an account is chosen by its card on « Comptes »
 * and opened from the bar (`enterAccount`), an M3U playlist by its row on
 * « Playlists M3U ». The switcher's own tests (its sections kept across a
 * switch, its favorites refresh, Ctrl+P) left with it.
 */

const xtreamStressUsername = 'stress';
const xtreamStressPassword = 'stress';
const dbWorkerBatchDelayMs = '20';

const localAFileName = 'switcher-local-a.m3u';
const localADisplayName = 'switcher-local-a';
const offlineLocalFileName = 'offline-local-source.m3u';
const offlineLocalDisplayName = 'offline-local-source';
const offlineXtreamName = 'Offline Cached Xtream';
const importingXtreamName = 'Importing Xtream Portal';

test.describe('Electron account switching', () => {
    test.describe.configure({ mode: 'serial' });
    test.setTimeout(120000);

    test('switches away from importing Xtream playlists, returns before completion, and avoids redundant reimport after caching', async ({
        dataDir,
        request,
    }) => {
        await resetMockServers(request, ['xtream']);
        const localAPath = writeTemporaryM3uFile(dataDir, localAFileName, [
            {
                groupTitle: 'News',
                name: 'Import Switch Local',
                url: 'https://streams.example.test/import-switch-local.m3u8',
            },
        ]);
        const app = await launchElectronApp(dataDir, {
            env: {
                IPTVNATOR_DB_WORKER_BATCH_DELAY_MS: dbWorkerBatchDelayMs,
                // Keep the slowed-down import in 100-row commits so the switch
                // below still happens mid-import (see xtream-responsiveness).
                IPTVNATOR_DB_WORKER_ROWS_PER_TRANSACTION: '100',
            },
        });

        try {
            await importM3uPlaylistFromNativeDialog(app, localAPath);
            await waitForM3uCatalog(app.mainWindow);

            await addXtreamPortal(app.mainWindow, {
                name: importingXtreamName,
                password: xtreamStressPassword,
                username: xtreamStressUsername,
            });

            const overlay = app.mainWindow.locator(
                '.workspace-loading-overlay, [data-test-id="aurora-loading-screen"]'
            );
            await expect(overlay).toBeVisible({ timeout: 15000 });
            await waitForDbOperationEvent(app.mainWindow, {
                operation: 'save-content',
                predicate: (event) =>
                    event.status === 'progress' &&
                    (event.current ?? 0) > 0 &&
                    (event.total ?? 0) > 0,
                timeoutMs: 30000,
            });

            await openM3uSource(app.mainWindow, localADisplayName);
            await waitForM3uCatalog(app.mainWindow);
            await expect(overlay).toHaveCount(0);

            await enterAccount(app.mainWindow, {
                title: importingXtreamName,
                tab: 'movies',
            });
            await expectPathname(
                app.mainWindow,
                /\/workspace\/xtreams\/[^/]+\/vod$/
            );
            await Promise.race([
                overlay.waitFor({ state: 'visible', timeout: 15000 }),
                waitForXtreamCatalog(app.mainWindow),
            ]);

            await waitForXtreamCatalog(app.mainWindow);

            await openM3uSource(app.mainWindow, localADisplayName);
            await waitForM3uCatalog(app.mainWindow);

            const startedBeforeReturn = await countDbEvents(
                app.mainWindow,
                'save-content',
                'started'
            );

            await enterAccount(app.mainWindow, {
                title: importingXtreamName,
                tab: 'movies',
            });
            await waitForXtreamCatalog(app.mainWindow);
            await expect(overlay).toHaveCount(0);

            await app.mainWindow.waitForTimeout(1200);

            const startedAfterReturn = await countDbEvents(
                app.mainWindow,
                'save-content',
                'started'
            );
            expect(startedAfterReturn).toBe(startedBeforeReturn);
        } finally {
            await closeElectronApp(app);
        }
    });

    test('keeps cached Xtream content browseable with an unavailable warning after the portal goes offline and after restart', async ({
        dataDir,
        request,
    }) => {
        await resetMockServers(request, ['xtream']);
        const offlineLocalPath = writeTemporaryM3uFile(
            dataDir,
            offlineLocalFileName,
            [
                {
                    groupTitle: 'News',
                    name: 'Offline Local Channel',
                    url: 'https://streams.example.test/offline-local.m3u8',
                },
            ]
        );
        let app = await launchElectronApp(dataDir);

        try {
            await openSettings(app.mainWindow);
            await selectSettingsOption(
                app.mainWindow,
                'select-startup-behavior',
                'restore-last-view'
            );
            await saveSettings(app.mainWindow);

            await addXtreamPortal(app.mainWindow, {
                name: offlineXtreamName,
                password: defaultXtreamPassword,
                username: defaultXtreamUsername,
            });
            await openWorkspaceSection(app.mainWindow, 'Movies');
            await waitForXtreamCatalog(app.mainWindow);

            await importM3uPlaylistFromNativeDialog(app, offlineLocalPath);
            await waitForM3uCatalog(app.mainWindow);

            await openSources(app.mainWindow);
            const dialog = await openSourceEditor(
                app.mainWindow,
                offlineXtreamName
            );
            await updateSourceDialog(dialog, {
                serverUrl: xtreamMockServer.replace(/:\d+$/, ':65530'),
            });
            await saveSourceDialog(app.mainWindow, dialog);

            await openM3uPlaylists(app.mainWindow);
            await sourceRowByTitle(app.mainWindow, offlineLocalDisplayName)
                .first()
                .click();
            await waitForM3uCatalog(app.mainWindow);

            await enterAccount(app.mainWindow, {
                title: offlineXtreamName,
                tab: 'movies',
            });
            await waitForXtreamCatalog(app.mainWindow);
            await expectXtreamUnavailableWarning(app.mainWindow);
            await expect(
                app.mainWindow.locator('.xtream-content-gate')
            ).toHaveCount(0);

            app = await restartElectronApp(app, dataDir);

            await waitForXtreamCatalog(app.mainWindow);
            await expectXtreamUnavailableWarning(app.mainWindow);
            await expect(
                app.mainWindow.locator('.xtream-content-gate')
            ).toHaveCount(0);
        } finally {
            await closeElectronApp(app);
        }
    });
});

/** An M3U playlist, opened from its row on « Playlists M3U ». */
async function openM3uSource(page: Page, title: string): Promise<void> {
    await openM3uPlaylists(page);
    await sourceRowByTitle(page, title).first().click();
}

async function expectPathname(page: Page, pattern: RegExp): Promise<void> {
    await expect
        .poll(() => new URL(page.url()).pathname, { timeout: 20000 })
        .toMatch(pattern);
}

async function countDbEvents(
    page: Page,
    operation: string,
    status: string
): Promise<number> {
    return page.evaluate(
        ({ operation, status: desiredStatus }) =>
            (window.__dbOperationEvents ?? []).filter(
                (event) =>
                    event.operation === operation &&
                    event.status === desiredStatus
            ).length,
        { operation, status }
    );
}

async function selectSettingsOption(
    page: Page,
    selectTestId: string,
    optionTestId: string
): Promise<void> {
    await page.getByTestId(selectTestId).click();
    await page.getByTestId(optionTestId).click();
    // The panel closes with an animation, and its transparent backdrop keeps
    // covering the page until then: the next click would be intercepted, and
    // Playwright's retries scroll the page to its bottom (C530, 12 Dec 2026).
    await expect(
        page.locator(
            '.cdk-overlay-transparent-backdrop.cdk-overlay-backdrop-showing'
        )
    ).toHaveCount(0);
}

async function expectXtreamUnavailableWarning(page: Page): Promise<void> {
    await expect(page.getByTestId('xtream-offline-warning')).toBeVisible({
        timeout: 20000,
    });
}
