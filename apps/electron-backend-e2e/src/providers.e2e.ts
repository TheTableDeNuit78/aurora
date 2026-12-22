import type { Page } from '@playwright/test';
import { applyTheme, expectTextContrast } from './theme-contrast';

import {
    addStalkerPortal,
    addXtreamPortal,
    closeElectronApp,
    defaultStalkerMacAddress,
    defaultStalkerPortalName,
    defaultXtreamPortalName,
    expect,
    expectPortalDebugSuccess,
    goToDashboard,
    launchElectronApp,
    openSources,
    resetMockServers,
    stalkerMockServer,
    test,
    waitForStalkerCatalog,
    waitForXtreamCatalog,
} from './electron-test-fixtures';
import { startSlowXtreamPortal } from './support/slow-xtream-portal';

test.describe('Electron Provider Smoke Tests', () => {
    test('@xtream @theme @electron keeps sync overlay text readable in both themes', async ({
        dataDir,
        request,
    }) => {
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        try {
            // Hold the cache read so the real local-library overlay stays
            // mounted while its theme and Material interaction states change.
            await app.electronApp.evaluate(({ ipcMain }) => {
                ipcMain.removeHandler('DB_GET_CATEGORIES');
                ipcMain.handle(
                    'DB_GET_CATEGORIES',
                    () =>
                        new Promise(() => {
                            // Intentionally pending until this isolated app closes.
                        })
                );
            });
            await addXtreamPortal(app.mainWindow);
            const overlay = app.mainWindow.locator(
                'app-workspace-shell-import-overlay .workspace-loading-overlay'
            );
            await expect(overlay).toContainText('Loading the saved catalog');
            const action = overlay.getByRole('button', { name: 'Stop sync' });
            for (const theme of ['light', 'dark', 'light'] as const) {
                await applyTheme(app.mainWindow, theme);
                for (const selector of [
                    'h3',
                    '.workspace-loading-overlay__badge',
                    '.workspace-loading-overlay__phase',
                    '.workspace-loading-overlay__detail',
                ]) {
                    await expectTextContrast(overlay.locator(selector));
                }
                // Leave headroom for Material's translucent hover/focus layer.
                await expectTextContrast(action, 6);
                await action.hover();
                await expectTextContrast(action);
                await action.focus();
                await expectTextContrast(action);
                await app.mainWindow.screenshot({
                    path: test.info().outputPath(`sync-overlay-${theme}.png`),
                });
            }
        } finally {
            await closeElectronApp(app);
        }
    });

    test('@xtream @electron loads Xtream content through the Electron IPC path', async ({
        dataDir,
        request,
    }) => {
        await resetMockServers(request, ['xtream']);

        const app = await launchElectronApp(dataDir);

        try {
            await addXtreamPortal(app.mainWindow);
            await waitForXtreamCatalog(app.mainWindow);
            await expectPortalDebugSuccess(app.mainWindow, 'xtream');

            await goToDashboard(app.mainWindow);
            await expectSourceListed(app.mainWindow, defaultXtreamPortalName);
        } finally {
            await closeElectronApp(app);
        }
    });

    test('@stalker @electron loads Stalker content through the Electron IPC path', async ({
        dataDir,
        request,
    }) => {
        await resetMockServers(request, ['stalker']);

        const app = await launchElectronApp(dataDir);

        try {
            await addStalkerPortal(app.mainWindow, {
                portalUrl: `${stalkerMockServer}/portal.php`,
            });
            await waitForStalkerCatalog(app.mainWindow);
            await expectPortalDebugSuccess(app.mainWindow, 'stalker');

            await goToDashboard(app.mainWindow);
            await expectSourceListed(app.mainWindow, defaultStalkerPortalName);
        } finally {
            await closeElectronApp(app);
        }
    });

    test('@stalker @electron delivers cmd to the portal decoded exactly once with query injection blocked', async ({
        dataDir,
        request,
    }) => {
        await resetMockServers(request, ['stalker']);

        const app = await launchElectronApp(dataDir);

        try {
            // Stored cmd with a pre-encoded token (%3A), a literal '+', and a
            // query-injection attempt (&injected=1#frag).
            const storedCmd =
                'ffrt3 http://example.com/ch/123?token=a%3Ab+c&injected=1#frag';

            const response = await app.mainWindow.evaluate(
                async ({ url, macAddress, cmd }) =>
                    window.electron.stalkerRequest({
                        url,
                        macAddress,
                        params: { action: 'create_link', type: 'itv', cmd },
                    }),
                {
                    url: `${stalkerMockServer}/portal.php`,
                    macAddress: defaultStalkerMacAddress,
                    cmd: storedCmd,
                }
            );

            const js = (
                response as {
                    js: { cmd_received: string; query_keys_received: string[] };
                }
            ).js;

            // The portal must see the stored cmd decoded exactly once —
            // %3A → ':', '+' → space — the same view it gets from a real STB.
            // The old encodeURIComponent transport double-encoded '%' and
            // delivered the %3A/+ sequences still encoded.
            expect(js.cmd_received).toBe(
                'ffrt3 http://example.com/ch/123?token=a:b c&injected=1#frag'
            );

            // The '&'/'#' inside cmd stayed inside the cmd value instead of
            // restructuring the portal query.
            expect(js.query_keys_received).toEqual([
                'JsHttpRequest',
                'action',
                'cmd',
                'type',
            ]);
        } finally {
            await closeElectronApp(app);
        }
    });

    test('@xtream @electron updates a slow account in place from the Sources page poster: no dialog, no loading screen', async ({
        dataDir,
        request,
    }) => {
        await resetMockServers(request, ['xtream']);
        // The local mock answers within Aurora's 450 ms: the refresh goes
        // through a slow provider, past the time a loading screen took to
        // show before R5 — and none shows now (C207 b, C216 a).
        const portal = await startSlowXtreamPortal();

        try {
            const app = await launchElectronApp(dataDir);

            try {
                await addXtreamPortal(app.mainWindow, {
                    serverUrl: portal.origin,
                });
                await waitForXtreamCatalog(app.mainWindow);
                await expectPortalDebugSuccess(app.mainWindow, 'xtream');

                await goToDashboard(app.mainWindow);
                portal.setDelays({
                    get_live_streams: 1_500,
                    get_vod_streams: 1_500,
                });
                await refreshXtreamSourceFromSources(
                    app.mainWindow,
                    defaultXtreamPortalName
                );
            } finally {
                await closeElectronApp(app);
            }
        } finally {
            await portal.close();
        }
    });
});

/**
 * The new source is listed in the sources view. The Home page never shows a
 * « Recently used sources » rail (Hugo, 17 Nov 2026 at 21:13: « dans accueil
 * ne jamais montre les sources recement »), so the source is looked for
 * there, and the Home page is checked to have none.
 */
async function expectSourceListed(page: Page, title: string): Promise<void> {
    await expect(page.getByTestId('dashboard-page')).toBeAttached({
        timeout: 20000,
    });
    await expect(page.getByTestId('dashboard-recent-sources-rail')).toHaveCount(
        0
    );

    // An account: « Comptes » is its poster alone since S2-6 (C167 b).
    await openSources(page);
    await expect(
        page.getByTestId('account-poster').locator('.poster__name')
    ).toHaveText(title, { timeout: 20000 });
}

async function refreshXtreamSourceFromSources(
    page: Page,
    title: string
): Promise<void> {
    // The account's poster (alone since S2-6, C167 b) and its « Prepare »:
    // the same flow as « Actualiser » (`PlaylistRefreshActionService.refresh`
    // → `XtreamRefreshFlowService.refresh`), an update in place since R5.
    await openSources(page);
    const poster = page.getByTestId('account-poster');
    await expect(poster.locator('.poster__name')).toHaveText(title, {
        timeout: 20000,
    });
    const prepare = poster.getByTestId('account-prepare');
    await expect(prepare).toBeEnabled();
    await prepare.click();

    // Held while it runs (C216 a), then free again; sampled the whole time:
    // never a confirmation, never a loading screen, never another page.
    await expect(prepare).toBeDisabled({ timeout: 5000 });
    const deadline = Date.now() + 60_000;
    while (await prepare.isDisabled()) {
        expect(Date.now()).toBeLessThan(deadline);
        await expect(page.locator('mat-dialog-container')).toHaveCount(0);
        await expect(
            page.locator('[data-test-id="aurora-loading-screen"]')
        ).toHaveCount(0);
        expect(page.url()).toMatch(/\/workspace\/sources$/u);
        await page.waitForTimeout(50);
    }
    await expect(page.locator('.mat-mdc-snack-bar-label').last()).toContainText(
        `${title} is up to date.`
    );
    await expect(poster.locator('.poster__name')).toHaveText(title);
}
