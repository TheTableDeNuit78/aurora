import type { Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    resetMockServers,
    test,
} from './electron-test-fixtures';
import { startSlowXtreamPortal as startSlowPortal } from './support/slow-xtream-portal';
import { openBarTab, refreshOpenAccount } from './workspace-bar.helpers';
import {
    readXtreamImportState,
    xtreamPlaylistIdFromUrl,
} from './xtream-import-wait';

/**
 * Aurora's loading screen (proposal N2, Hugo, 17 Nov 2026): a new account's
 * first import that outlasts 450 ms covers the app with the screen — its
 * percentage, one step per content type, the journal, "Continue without
 * waiting" — until everything has arrived, then "Open Aurora". While the
 * account works behind the open app, a ring in the bar says so (idea 111).
 */
const SCREEN = '[data-test-id="aurora-loading-screen"]';
const RING = '[data-test-id="workspace-work-ring"]';

interface ScreenTrace {
    buttons: string[];
    maxPercent: number;
}

/**
 * Notes every label the screen's main button shows and its highest
 * percentage: "Open Aurora" stays up 0.3 s, shorter than a poll can promise.
 */
async function traceScreen(page: Page): Promise<void> {
    await page.evaluate((selector) => {
        const trace: ScreenTrace = { buttons: [], maxPercent: -1 };
        (window as unknown as { __auroraScreen: ScreenTrace }).__auroraScreen =
            trace;
        const note = () => {
            const screen = document.querySelector(selector);
            if (!screen) return;
            const label = screen
                .querySelector('[data-test-id="aurora-loading-continue"]')
                ?.textContent?.trim();
            if (label && !trace.buttons.includes(label)) {
                trace.buttons.push(label);
            }
            const percent = Number(
                screen
                    .querySelector('[data-test-id="aurora-loading-percent"]')
                    ?.getAttribute('aria-valuenow')
            );
            if (Number.isFinite(percent)) {
                trace.maxPercent = Math.max(trace.maxPercent, percent);
            }
        };
        new MutationObserver(note).observe(document.body, {
            attributes: true,
            characterData: true,
            childList: true,
            subtree: true,
        });
    }, SCREEN);
}

function readTrace(page: Page): Promise<ScreenTrace> {
    return page.evaluate(
        () =>
            (window as unknown as { __auroraScreen: ScreenTrace })
                .__auroraScreen
    );
}

test.describe("Aurora's loading screen", () => {
    test("@xtream @electron covers a new account's slow first import, then opens Aurora; under it the shortcuts stand still, and « Continue without waiting » opens the app while the import goes on, its ring in the bar", async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(180_000);
        await resetMockServers(request, ['xtream']);
        const portal = await startSlowPortal({
            get_live_streams: 1_500,
            get_vod_streams: 1_500,
            get_series: 1_500,
        });
        const patient = await startSlowPortal({ get_series: 14_000 });
        try {
            const app = await launchElectronApp(dataDir);
            try {
                const page = app.mainWindow;
                await traceScreen(page);
                await addXtreamPortal(page, {
                    name: 'Slow new account',
                    serverUrl: portal.origin,
                });

                const screen = page.locator(SCREEN);
                await expect(screen).toBeVisible({ timeout: 15_000 });
                await expect(
                    page.getByRole('dialog', { name: 'Preparing your account' })
                ).toBeVisible();
                await expect(
                    screen.getByRole('progressbar', { name: 'Catalog loading' })
                ).toHaveAttribute('aria-valuenow', /^\d+$/);
                // One step per content type; a new account has no library yet.
                for (const type of ['live', 'vod', 'series']) {
                    await expect(
                        screen.locator(`[data-step^="${type}:"]`)
                    ).toHaveCount(1);
                }
                await expect(
                    screen.locator('[data-step^="prepare:"]')
                ).toHaveCount(0);
                await expect(screen).toContainText('Slow new account');
                // The card of IPTVnator never shows with it.
                await expect(
                    page.locator('.workspace-loading-overlay')
                ).toHaveCount(0);

                await expect(screen).toHaveCount(0, { timeout: 60_000 });
                const trace = await readTrace(page);
                expect(trace.buttons).toEqual([
                    'Continue without waiting',
                    'Open Aurora',
                ]);
                expect(trace.maxPercent).toBe(100);

                const playlistId = xtreamPlaylistIdFromUrl(page.url());
                expect(playlistId).not.toBeNull();
                const imported = {
                    status: 'completed',
                    hasCategories: true,
                    hasContent: true,
                };
                expect(
                    await readXtreamImportState(page, playlistId as string)
                ).toEqual({
                    live: imported,
                    movie: imported,
                    series: imported,
                });

                // A second account, its series held 14 s. Under the screen
                // Ctrl/Cmd+F opened the search and paused the loading (since
                // R3 it puts the cursor in the bar's search box, held as
                // well), Ctrl/Cmd+R the history (its shortcut left the app
                // since: 3R-ENLEVER-CTRL-R-F4), Ctrl/Cmd+K the command palette
                // over it (it left the app since:
                // 3R-PALETTE-CTRL-K-SUPPRIMER-F1; +P, the switcher's, left in
                // R3), and the help key its dialog (29 Nov 2026, seen in the
                // app). Its buttons are the way out; F5 still reloads (choice
                // C195).
                await addXtreamPortal(page, {
                    name: 'Patient account',
                    serverUrl: patient.origin,
                });
                await expect(screen).toBeVisible({ timeout: 15_000 });
                const url = page.url();
                const loupe = page.locator(
                    'app-workspace-shell-header .search-field input[type="search"]'
                );
                for (const key of [
                    'Control+f',
                    // Bound to nothing — +R since its shortcut left, +K since
                    // the palette left, +P since R3: still nothing under it.
                    'Control+r',
                    'Control+k',
                    'Control+p',
                    '?',
                ]) {
                    await page.keyboard.press(key);
                    // A press that acts does so within a frame or two.
                    await page.waitForTimeout(300);
                    expect(page.url(), key).toBe(url);
                    await expect(screen, key).toBeVisible();
                    await expect(loupe, key).not.toBeFocused();
                    await expect(
                        page.locator('mat-dialog-container'),
                        key
                    ).toHaveCount(0);
                }

                // The screen gone, the page is no longer held.
                await screen
                    .getByRole('button', { name: 'Continue without waiting' })
                    .click();
                await expect(screen).toHaveCount(0, { timeout: 3_000 });
                await expect(
                    page.locator('.workspace-loading-overlay')
                ).toHaveCount(0);
                // R3 (Hugo, 29 Nov 2026 at 20:42, C215 a): Ctrl/Cmd+F puts
                // the cursor in the bar's search box, on the page shown.
                const shown = new URL(page.url()).pathname;
                await page.keyboard.press('Control+f');
                await expect(loupe).toBeFocused({ timeout: 5_000 });
                expect(new URL(page.url()).pathname).toBe(shown);

                // Idea 111: the ring says where the import is, on any page;
                // its click brings the screen back, over that page too.
                const patientId = xtreamPlaylistIdFromUrl(page.url());
                expect(patientId).not.toBeNull();
                const ring = page.locator(RING);
                await openBarTab(page, 'Dashboard');
                await expect(ring).toHaveAttribute('aria-label', /\s\d+\s%$/);
                await page.screenshot({
                    animations: 'disabled',
                    path: test.info().outputPath('compte-rond-import.png'),
                });
                await ring.click();
                await expect(screen).toBeVisible();
                await expect(ring).toHaveCount(0);
                await screen
                    .getByRole('button', { name: 'Continue without waiting' })
                    .click();
                await expect(screen).toHaveCount(0, { timeout: 3_000 });
                await expect(ring).toBeVisible();

                // The import goes on behind the open app, and does not cover
                // it again.
                await expect
                    .poll(
                        async () =>
                            (
                                await readXtreamImportState(
                                    page,
                                    patientId as string
                                )
                            ).series.status,
                        { timeout: 60_000 }
                    )
                    .toBe('completed');
                await expect(screen).toHaveCount(0);
                await expect(ring).toHaveCount(0);

                // « Refresh » updates in place: the ring turns, without a
                // number, until it is done, and the page stays open.
                patient.setDelays({ get_series: 4_000 });
                await openBarTab(page, 'Movies');
                await refreshOpenAccount(page);
                await expect(ring).toHaveRole('progressbar');
                await expect(screen).toHaveCount(0);
                await page.screenshot({
                    animations: 'disabled',
                    path: test.info().outputPath('compte-rond-sur-place.png'),
                });
                await expect(ring).toHaveCount(0, { timeout: 30_000 });
            } finally {
                await closeElectronApp(app);
            }
        } finally {
            await portal.close();
            await patient.close();
        }
    });
});
