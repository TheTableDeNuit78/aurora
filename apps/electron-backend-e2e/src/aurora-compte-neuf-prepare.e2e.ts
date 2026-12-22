import type { Page } from '@playwright/test';
import { openPathInApp } from './aurora-grid-gap-watch';
import {
    closeElectronApp,
    expect,
    launchElectronApp,
    resetMockServers,
    test,
    xtreamMockServer,
} from './electron-test-fixtures';
import { startSlowXtreamPortal } from './support/slow-xtream-portal';

/**
 * 3B-COMPTE-NEUF-PREPARE (Hugo, 3 Dec 2026 at 19:25: « quand j'importe ma
 * save il remet mon compte mais je n'ai pas les vitrines […] il doit se faire
 * direct quand je met ma save ou un nouveau compte »). An Xtream account in
 * the base without any catalog — as a backup or the phone hand it — is
 * prepared in the background while Hugo stays on the dashboard: its film rail
 * appears by itself, nothing covers the dashboard, and Films then opens on
 * its cards without the loading screen.
 */
const ACCOUNT_ID = 'compte-neuf-e2e';
/** The fake Xtream's account with films added these last days. */
const LOGIN = 'nouveautes';
const LOADING =
    '.workspace-loading-overlay, [data-test-id="aurora-loading-screen"]';
/** What must never cover the dashboard: the loading screens, a toast. */
const OVER_HOME = `${LOADING}, mat-snack-bar-container`;
const FILM_CARDS = 'app-category-content-view app-grid-list mat-card';

interface OverlayWatch {
    __auroraFirstImportSeen?: Element[];
}

/** Every 100 ms, each distinct element over the page is kept, once. */
async function watchOverHome(page: Page): Promise<void> {
    await page.evaluate((selector) => {
        const seen: Element[] = [];
        (window as unknown as OverlayWatch).__auroraFirstImportSeen = seen;
        window.setInterval(() => {
            document.querySelectorAll(selector).forEach((element) => {
                if (!seen.includes(element)) seen.push(element);
            });
        }, 100);
    }, OVER_HOME);
}

function seenOverHome(page: Page): Promise<string[]> {
    return page.evaluate(() =>
        ((window as unknown as OverlayWatch).__auroraFirstImportSeen ?? []).map(
            (element) => `${element.tagName.toLowerCase()}.${element.className}`
        )
    );
}

test.describe('A new account prepares itself (3B-COMPTE-NEUF-PREPARE)', () => {
    test('an account without catalog: the home film rail fills by itself, nothing over it, then Films opens without the loading screen', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(180_000);
        await resetMockServers(request, ['xtream']);

        await addAccountWithoutCatalog(dataDir, xtreamMockServer);

        // Launched again, the watch at once (30 s in the real app).
        const app = await launchElectronApp(dataDir, {
            env: { AURORA_XTREAM_DAILY_UPDATE_START_MS: '0' },
        });
        const page = app.mainWindow;
        try {
            await watchOverHome(page);
            // Hugo stays on the dashboard: the film rail comes by itself.
            const railCards = page.getByTestId(
                'dashboard-xtream-recently-added-rail-card'
            );
            await expect(railCards.first()).toBeVisible({ timeout: 60_000 });
            expect(await railCards.count()).toBeGreaterThan(0);
            expect(page.url()).toMatch(/\/workspace\/dashboard/);
            const statuses = await page.evaluate(
                (id) =>
                    Promise.all(
                        ['movie', 'live', 'series'].map((type) =>
                            window.electron.dbGetAppState(
                                `xtream-import-status:${id}:${type}`
                            )
                        )
                    ),
                ACCOUNT_ID
            );
            expect(statuses).toEqual(['completed', 'completed', 'completed']);

            // Films opens on its cards, never through the loading screen (the
            // account's Films, its base taken from the dashboard's URL).
            const home = new URL(page.url()).pathname;
            await openPathInApp(
                page,
                home.replace(
                    /\/workspace\/dashboard.*$/,
                    `/workspace/xtreams/${encodeURIComponent(ACCOUNT_ID)}/vod`
                )
            );
            await expect(page.locator(FILM_CARDS).first()).toBeVisible({
                timeout: 30_000,
            });
            await expect(page.locator(LOADING)).toHaveCount(0);
            // 3 s more under the watch (every 100 ms): no late loading screen.
            await page.evaluate(
                () =>
                    new Promise<void>((resolve) =>
                        window.setTimeout(resolve, 3_000)
                    )
            );
            expect(await page.locator(FILM_CARDS).count()).toBeGreaterThan(0);
            // Not one distinct loading screen, overlay or toast, from the
            // launch to here.
            expect(await seenOverHome(page)).toEqual([]);
        } finally {
            await closeElectronApp(app);
        }
    });

    /**
     * 3B-COMPTE-NEUF-DL-E2E (the 5th window, 5 Dec 2026): Films opened WHILE
     * the account prepares waits for the preparation (the route's guard,
     * `xtream-workspace-route-session.service.ts`, proved in jest) — the
     * provider is asked for the films list once, never a second download of
     * the whole catalog over the first.
     */
    test('Films opened while the account prepares: the provider is asked for the films list once', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(180_000);
        await resetMockServers(request, ['xtream']);
        // The provider holds the films list 8 s: Films opens meanwhile.
        const portal = await startSlowXtreamPortal({ get_vod_streams: 8_000 });
        try {
            await addAccountWithoutCatalog(dataDir, portal.origin);
            const app = await launchElectronApp(dataDir, {
                env: { AURORA_XTREAM_DAILY_UPDATE_START_MS: '0' },
            });
            const page = app.mainWindow;
            try {
                await expect(page).toHaveURL(/\/workspace\/dashboard/, {
                    timeout: 60_000,
                });
                // The preparation asked for the films list; it is held.
                await expect
                    .poll(() => portal.asked('get_vod_streams'), {
                        timeout: 60_000,
                    })
                    .toBe(1);
                expect(
                    await page.evaluate(
                        (id) =>
                            window.electron.dbGetAppState(
                                `xtream-import-status:${id}:movie`
                            ),
                        ACCOUNT_ID
                    )
                ).not.toBe('completed');

                const home = new URL(page.url()).pathname;
                await openPathInApp(
                    page,
                    home.replace(
                        /\/workspace\/dashboard.*$/,
                        `/workspace/xtreams/${encodeURIComponent(ACCOUNT_ID)}/vod`
                    )
                );
                await expect(page.locator(FILM_CARDS).first()).toBeVisible({
                    timeout: 60_000,
                });
                // 3 s more: no late second download either.
                await page.evaluate(
                    () =>
                        new Promise<void>((resolve) =>
                            window.setTimeout(resolve, 3_000)
                        )
                );
                expect(portal.asked('get_vod_streams')).toBe(1);
                expect(
                    await page.evaluate(
                        (id) =>
                            window.electron.dbGetAppState(
                                `xtream-import-status:${id}:movie`
                            ),
                        ACCOUNT_ID
                    )
                ).toBe('completed');
            } finally {
                await closeElectronApp(app);
            }
        } finally {
            await portal.close();
        }
    });
});

/**
 * The account, in the base without its catalog: as a backup restores it, or
 * the phone adds it (the account's document, as the list of accounts reads
 * it). The day's update is off in this launch.
 */
async function addAccountWithoutCatalog(
    dataDir: string,
    serverUrl: string
): Promise<void> {
    const app = await launchElectronApp(dataDir);
    try {
        await app.mainWindow.evaluate(
            ({ id, url, login }) =>
                window.electron.dbUpsertAppPlaylist({
                    _id: id,
                    title: 'Compte neuf',
                    serverUrl: url,
                    username: login,
                    password: login,
                    count: 0,
                    importDate: '2026-01-01',
                    lastUsage: '2026-01-01',
                    autoRefresh: false,
                }),
            { id: ACCOUNT_ID, url: serverUrl, login: LOGIN }
        );
    } finally {
        await closeElectronApp(app);
    }
}
