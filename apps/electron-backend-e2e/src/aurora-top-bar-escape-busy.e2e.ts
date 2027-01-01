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
import { showM3uPlaylists } from './workspace-bar.helpers';

/**
 * 3R-E2E-BARRE-ECHAP-CHARGE (4 Dec 2026): under the load of the full e2e,
 * Escape did not close « ⋯ » (aurora-top-bar, « no Bibliothèque tab »). The
 * key came before the panel's `toggle` turned its button's tooltip off; the
 * tooltip, still shown, ate it (preventDefault) and the panel stayed open.
 * Here the page's thread is held 400 ms right after the click, and Escape is
 * pressed meanwhile — a loaded machine, every time. Before the fix: still
 * open with the tooltip shown, closed without it
 * (notes/fenetre-5-3r/barre-echap/preuve-1240.txt). With an account and
 * « M3U playlists » shown (#3309): « ⋯ » would be empty and is not drawn.
 */
async function escapeWhileBusy(
    page: Page,
    withTooltip: boolean
): Promise<{ openedBeforeEscape: boolean; stillOpen: boolean }> {
    const button = page.locator('[data-test-id="rail-more"]');
    const panel = page.locator('#rail-more-panel');
    const tooltip = page.locator('.rail-more-tip');
    if (withTooltip) {
        await button.hover();
        await tooltip.waitFor({ state: 'visible' });
    } else {
        await page.mouse.move(5, 300);
        await tooltip.waitFor({ state: 'hidden' });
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

// One launch and one account for both cases: they were two tests, each its
// own app and its own account (the hunt for duplicate tests,
// 3O-CHASSE-QUASI-DOUBLONS-F1, Hugo #189, 21 Dec 2026). The case without the
// tooltip first, as on a fresh app; then the one the fix is about.
test('@electron Escape closes « ⋯ » even when it comes before the opening is done, without then with its tooltip', async ({
    dataDir,
    request,
}) => {
    await resetMockServers(request, ['xtream']);
    const app = await launchElectronApp(dataDir);
    try {
        const page = app.mainWindow;
        await addXtreamPortal(page);
        await waitForXtreamWorkspaceReady(page);
        await showM3uPlaylists(page);
        await page.locator('[data-test-id="rail-more"]').waitFor({
            state: 'visible',
        });
        for (const [withTooltip, tip] of [
            [false, 'no tooltip'],
            [true, 'tooltip shown'],
        ] as const) {
            const result = await escapeWhileBusy(page, withTooltip);
            expect(result.openedBeforeEscape, tip).toBe(true);
            expect(
                result.stillOpen,
                `« ⋯ » still open after Escape (${tip})`
            ).toBe(false);
        }
    } finally {
        await closeElectronApp(app);
    }
});
