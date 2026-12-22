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

// D3 (Hugo, 24 Nov 2026 at 20:23: « faudrait faire par série […] commence par
// la série 1 »): a movie's and a series' sheet scroll in
// `app-portal-detail-shell`, and the old Aurora's sheet scrolled in its page,
// whose bar was the old page bar (`styles.css:416-471`, D566) — 16px, as
// Films, Series, Live and the home page have it. The shell had the app-wide
// 6px bar. `marketing` keeps the mock's own catalogue: « Black Harbor » is its
// first movie, « Skyline Sentinels » one of its series.

async function openSheet(
    page: Page,
    tab: 'movies' | 'series',
    title: string
): Promise<void> {
    await page.getByTestId(`bar-tab-${tab}`).click();
    await expect(page).toHaveURL(tab === 'movies' ? /\/vod/ : /\/series/);
    await page
        .locator('app-workspace-context-panel .category-item:visible')
        .first()
        .click();
    const card = page
        .locator('.category-content-layout mat-card')
        .filter({ hasText: title })
        .first();
    await expect(card).toBeVisible({ timeout: 20_000 });
    await card.click();
    await expect(page.locator('.details__title')).toContainText(title, {
        timeout: 20_000,
    });
}

/** The width the shell gives its scrollbar (its gutter is kept stable). */
function scrollbarWidth(page: Page): Promise<number> {
    return page
        .locator('app-portal-detail-shell')
        .evaluate(
            (shell: HTMLElement) => shell.offsetWidth - shell.clientWidth
        );
}

for (const sheet of [
    { tab: 'movies', title: 'Black Harbor' },
    { tab: 'series', title: 'Skyline Sentinels' },
] as const) {
    test(`@electron @aurora ${sheet.tab}: the sheet's scrollbar is the old page's, 16px`, async ({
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
            await openSheet(page, sheet.tab, sheet.title);

            const shell = page.locator('app-portal-detail-shell');
            // The sheet itself scrolls, not a page around it, and keeps its
            // bar's gutter when it is short enough not to (« Black Harbor »
            // fits in 900px): the width is read either way.
            expect(
                await shell.evaluate((element: HTMLElement) => {
                    const style = getComputedStyle(element);
                    return [style.overflowY, style.scrollbarGutter];
                })
            ).toEqual(['auto', 'stable']);
            expect(await scrollbarWidth(page)).toBe(16);
        } finally {
            await closeElectronApp(app);
        }
    });
}
