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

// 4.4 point 11 (Hugo, 24 Nov 2026 at 20:23: « commence par la série 1 »):
// the old sheet said « Épisode marqué comme vu / non vu » once the mark was
// written (SeriesDetailPage.tsx:607-627, fiche-serie.md:93-94) — no toast on
// a failure. In English, as the suite runs. `marketing`'s first series is
// « Skyline Sentinels » (three seasons of six). A row's ids are
// `data-testid`, not this suite's usual `data-test-id`.

async function openSkylineSentinels(page: Page): Promise<void> {
    await page.getByTestId('bar-tab-series').click();
    await expect(page).toHaveURL(/\/series/);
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
    await expect(page.locator('app-episode-item').first()).toBeVisible({
        timeout: 20_000,
    });
    await page.mouse.move(1, 1);
}

test('@electron @aurora marking one episode says so once it is written', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(120_000);
    await resetMockServers(request, ['xtream']);
    const app = await launchElectronApp(dataDir);
    const page = app.mainWindow;
    try {
        await page.setViewportSize({ width: 1600, height: 900 });
        await addXtreamPortal(page, {
            username: 'marketing',
            password: 'marketing',
        });
        await waitForXtreamWorkspaceReady(page);
        await openSkylineSentinels(page);
        const item = page.locator('app-episode-item').first();
        // The container: Material gives `.mat-mdc-snack-bar-label` to two
        // nested divs of one snackbar.
        const toast = (text: string) =>
            page.locator('mat-snack-bar-container', { hasText: text });
        const toggle = item.locator('[data-testid="episode-watched-toggle"]');
        await item.hover();
        await toggle.click();
        await expect(toast('Episode marked as watched')).toBeVisible();
        // Said once.
        await expect(page.locator('mat-snack-bar-container')).toHaveCount(1);
        await expect(
            item.locator('[data-testid="episode-watched-badge"]').first()
        ).toBeVisible();
        await toggle.click();
        await expect(toast('Episode marked as unwatched')).toBeVisible();
    } finally {
        await closeElectronApp(app);
    }
});
