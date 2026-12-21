import type { Locator } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import { startSlowXtreamPortal } from './support/slow-xtream-portal';

// #32 (21 Nov 2026, seen by the fenêtre 4 in the exe at 1264 × 681): a series
// never opened before, scrolled down to its waiting rows while it loads, threw
// the reader back to the top when it arrived — the page swaps its waiting
// shell for the loaded one, and the scroll lives on the shell.

const scrollTop = (shell: Locator): Promise<number> =>
    shell.evaluate((element) => element.scrollTop);

test('@electron @aurora a series sheet keeps where the reader scrolled while it loaded', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(120_000);
    await resetMockServers(request, ['xtream']);
    // The series' own details (`get_series_info`) held 6 s: the sheet waits.
    const portal = await startSlowXtreamPortal({ get_series_info: 6_000 });
    try {
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        try {
            await page.setViewportSize({ width: 1264, height: 681 });
            await addXtreamPortal(page, {
                username: 'marketing',
                password: 'marketing',
                serverUrl: portal.origin,
            });
            await waitForXtreamWorkspaceReady(page);
            await page.getByTestId('bar-tab-series').click();
            await page
                .locator('app-workspace-context-panel .category-item:visible')
                .first()
                .click();
            const card = page
                .locator('.category-content-layout mat-card')
                .filter({ hasText: 'Skyline Sentinels' })
                .first();
            await expect(card).toBeVisible({ timeout: 20_000 });
            await card.click();

            // While it waits, the wheel takes the reader down to the rows.
            const waiting = page.locator(
                '[data-test-id="episodes-skeleton-section"]'
            );
            await expect(
                waiting.locator('[data-testid="episode-skeleton"]')
            ).toHaveCount(6);
            const shell = page.locator('app-portal-detail-shell');
            await page.mouse.move(640, 400);
            await page.mouse.wheel(0, 400);
            // Settled: two reads 150 ms apart agree.
            await expect
                .poll(async () => {
                    const before = await scrollTop(shell);
                    await page.waitForTimeout(150);
                    return before > 100 && before === (await scrollTop(shell));
                })
                .toBe(true);
            const stood = await scrollTop(shell);
            // Still waiting: the scroll was taken on the waiting sheet.
            await expect(waiting).toBeVisible();

            // The series lands where the reader stood, not at the top — and
            // stays there.
            await expect(
                page.locator(
                    'app-season-container .episodes-list app-episode-item'
                )
            ).toHaveCount(6, { timeout: 20_000 });
            await expect(waiting).toHaveCount(0);
            expect(await scrollTop(shell)).toBe(stood);
            await page.waitForTimeout(500);
            expect(await scrollTop(shell)).toBe(stood);
        } finally {
            await closeElectronApp(app);
        }
    } finally {
        await portal.close();
    }
});
