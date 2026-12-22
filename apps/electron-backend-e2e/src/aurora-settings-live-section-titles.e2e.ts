import type { Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    openSettings,
    openSettingsSection,
    resetMockServers,
    saveSettings,
    setSwitch,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';

// ---------------------------------------------------------------------------
// Idea 7, C104 B (Hugo, 22 Nov 2026 at 14:56: « il faut pas sup des chaines
// ou quoi ou des faux titres alors quils donnent un live »): Direct hides the
// provider's section titles that play nothing, and Réglages › Général brings
// them back — « Montrer les faux titres de Direct », off by default. The
// `cadres` portal heads its two blocks with « ##### GENERAL ##### » and
// « ##### SPORT ##### », with no guide nor archive.
// ---------------------------------------------------------------------------

const tileNames = (page: Page) =>
    page
        .locator('app-grid-list.live-all-items-grid mat-card.grid-card--tile')
        .evaluateAll((tiles) =>
            tiles
                .map((tile) =>
                    (tile.getAttribute('aria-label') ?? '').split(',')[0].trim()
                )
                .sort()
        );

async function setSectionTitlesShown(page: Page, on: boolean): Promise<void> {
    await openSettings(page);
    await openSettingsSection(page, 'general');
    const toggle = page.locator(
        '[data-test-id="show-live-section-titles-toggle"] [role="switch"]'
    );
    await toggle.scrollIntoViewIfNeeded();
    await setSwitch(toggle, on);
    await saveSettings(page);
}

test.describe('Aurora: « Montrer les faux titres de Direct » (idea 7)', () => {
    test('is off by default, and brings the section titles back to Direct, then hides them again', async ({
        dataDir,
        request,
    }, testInfo) => {
        test.setTimeout(240_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        const hidden = [
            'FR DISNEY+ 5',
            'FR FRANCE 2',
            'FR TF1 FHD',
            'LIVE EVENT',
            'Québec LCN HD',
        ];
        try {
            await page.setViewportSize({ width: 1600, height: 900 });
            await addXtreamPortal(page, {
                username: 'cadres',
                password: 'cadres',
            });
            await waitForXtreamWorkspaceReady(page);
            await page.getByTestId('bar-tab-live').click();
            await expect
                .poll(() => tileNames(page), { timeout: 60_000 })
                .toEqual(hidden);

            // Off by default, under its search anchor in the Channels card.
            await openSettings(page);
            await openSettingsSection(page, 'general');
            const toggle = page.locator(
                '[data-setting-id="show-live-section-titles"] [data-test-id="show-live-section-titles-toggle"] [role="switch"]'
            );
            await toggle.scrollIntoViewIfNeeded();
            await expect(toggle).toHaveAttribute('aria-checked', 'false');
            await page.screenshot({
                path: testInfo.outputPath('reglages-faux-titres.png'),
            });

            await setSectionTitlesShown(page, true);
            await page.getByTestId('bar-tab-live').click();
            await expect
                .poll(() => tileNames(page), { timeout: 30_000 })
                .toEqual([...hidden, 'GENERAL', 'SPORT'].sort());

            await setSectionTitlesShown(page, false);
            await page.getByTestId('bar-tab-live').click();
            await expect
                .poll(() => tileNames(page), { timeout: 30_000 })
                .toEqual(hidden);
        } finally {
            await closeElectronApp(app);
        }
    });
});
