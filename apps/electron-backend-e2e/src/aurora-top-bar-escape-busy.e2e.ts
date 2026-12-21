import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import type { Page } from '@playwright/test';

/**
 * 3R-E2E-BARRE-ECHAP-CHARGE (4 Dec 2026): under the load of the full e2e,
 * Escape did not close « ⋯ » (aurora-top-bar, « no Bibliothèque tab »). The
 * key came before the panel's `toggle` turned its button's tooltip off; the
 * tooltip, still shown, ate it (preventDefault) and the panel stayed open.
 * Here the page's thread is held 400 ms right after the click, and Escape is
 * pressed meanwhile — a loaded machine, every time. Before the fix: still
 * open with the tooltip shown, closed without it
 * (notes/fenetre-5-3r/barre-echap/preuve-1240.txt). With an account: before
 * any, « ⋯ » would be empty and is not drawn.
 */
async function escapeWhileBusy(
    page: Page,
    withTooltip: boolean
): Promise<{ openedBeforeEscape: boolean; stillOpen: boolean }> {
    const button = page.locator('[data-test-id="rail-more"]');
    const panel = page.locator('#rail-more-panel');
    await addXtreamPortal(page);
    await waitForXtreamWorkspaceReady(page);
    await button.waitFor({ state: 'visible' });
    if (withTooltip) {
        await button.hover();
        await page.locator('.rail-more-tip').waitFor({ state: 'visible' });
    } else {
        await page.mouse.move(5, 300);
    }
    const busy = page.evaluate(() => {
        (
            document.querySelector('[data-test-id="rail-more"]') as HTMLElement
        ).click();
        const end = performance.now() + 400;
        while (performance.now() < end) {
            // The page's thread held, as under load.
        }
        return (
            document.querySelector('#rail-more-panel') as HTMLElement
        ).matches(':popover-open');
    });
    await page.waitForTimeout(100);
    await page.keyboard.press('Escape');
    const openedBeforeEscape = await busy;
    await page.waitForTimeout(1500);
    const stillOpen = await panel.evaluate((el) => el.matches(':popover-open'));
    return { openedBeforeEscape, stillOpen };
}

test('@electron Escape closes « ⋯ » even when it comes before the opening is done, its tooltip shown', async ({
    dataDir,
    request,
}) => {
    await resetMockServers(request, ['xtream']);
    const app = await launchElectronApp(dataDir);
    try {
        const result = await escapeWhileBusy(app.mainWindow, true);
        expect(result.openedBeforeEscape).toBe(true);
        expect(result.stillOpen, '« ⋯ » still open after Escape').toBe(false);
    } finally {
        await closeElectronApp(app);
    }
});

test('@electron Escape closes « ⋯ » even when it comes before the opening is done, no tooltip', async ({
    dataDir,
    request,
}) => {
    await resetMockServers(request, ['xtream']);
    const app = await launchElectronApp(dataDir);
    try {
        const result = await escapeWhileBusy(app.mainWindow, false);
        expect(result.openedBeforeEscape).toBe(true);
        expect(result.stillOpen, '« ⋯ » still open after Escape').toBe(false);
    } finally {
        await closeElectronApp(app);
    }
});
