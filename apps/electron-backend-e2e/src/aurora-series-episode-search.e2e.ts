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

// Idea 23 (CHOISIES.md:108; Hugo, 22 Nov 2026 at 14:45: « prend en compte
// que le reste dans ton tableau c'est a faire »): the old sheet's « Chercher
// un épisode (titre, S02E04)… » above its seasons (SeriesDetailPage.tsx:
// 294-328, 787-796). `marketing`'s « Skyline Sentinels » has three seasons
// of six episodes (marketing-stories.ts): « Night Ferry » is S02E05.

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
    await expect(page.locator('.details__title')).toContainText(
        'Skyline Sentinels',
        { timeout: 20_000 }
    );
}

test('@electron @aurora finds an episode of any season by its code or a word of its title', async ({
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

        const container = page.locator('app-season-container');
        const field = container.getByTestId('episode-search');
        const tabs = container.locator('[role="tab"]');
        const rows = container.locator('app-episode-item');
        const codes = container.locator(
            'app-episode-item .episode-item__number'
        );
        await expect(tabs).toHaveCount(3, { timeout: 20_000 });
        await expect(rows).toHaveCount(6);

        // The old `.searchBox`: the placeholder, 39 px high, 320 px at most,
        // the 15 px magnifier inside; above the seasons.
        await expect(field).toHaveAttribute(
            'placeholder',
            'Search for an episode (title, S02E04)…'
        );
        const fieldBox = await field.boundingBox();
        const tabsBox = await tabs.first().boundingBox();
        expect(fieldBox && tabsBox).toBeTruthy();
        expect(fieldBox?.height).toBeCloseTo(39, 0);
        expect(fieldBox?.width).toBeLessThanOrEqual(320);
        expect((fieldBox?.y ?? 0) + (fieldBox?.height ?? 0)).toBeLessThan(
            tabsBox?.y ?? 0
        );

        // A code: that episode alone, its season written before it, the
        // seasons and their actions away.
        await field.fill('s2e4');
        await expect(codes).toHaveText(['S02E04']);
        await expect(rows.first()).toContainText('The Silent Floor');
        await expect(tabs).toHaveCount(0);
        await expect(container.getByTestId('season-actions')).toBeHidden();

        // A number: that episode in every season.
        await field.fill('e01');
        await expect(codes).toHaveText(['S01E01', 'S02E01', 'S03E01']);

        // A word of the title, case ignored.
        await field.fill('FERRY');
        await expect(codes).toHaveText(['S02E05']);
        await expect(rows.first()).toContainText('Night Ferry');
        await page.screenshot({
            path: test.info().outputPath('episode-search.png'),
        });

        // Nothing: said so. Escape: the seasons as they were.
        await field.fill('nowhere at all');
        await expect(rows).toHaveCount(0);
        await expect(container.getByTestId('episode-search-none')).toHaveText(
            'No episode matches.'
        );
        await field.press('Escape');
        await expect(field).toHaveValue('');
        await expect(tabs).toHaveCount(3);
        await expect(rows).toHaveCount(6);
    } finally {
        await closeElectronApp(app);
    }
});
