import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import {
    applyTheme,
    expectTextContrast,
    measureBackdropTextContrast,
} from './theme-contrast';
import { openBarMore, openBarTab } from './workspace-bar.helpers';

test('keeps compact navigation and source/category text legible in both themes', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(120_000);
    await resetMockServers(request, ['xtream']);
    const app = await launchElectronApp(dataDir);
    const page = app.mainWindow;
    try {
        await page.setViewportSize({ width: 1280, height: 900 });
        await addXtreamPortal(page);
        await waitForXtreamWorkspaceReady(page);
        const categories = page.locator('.category-item');
        await categories.first().click();
        const selected = page.locator(
            '.category-item.selected .nav-item-label'
        );
        await expect(selected).toBeVisible();

        for (const theme of ['light', 'dark'] as const) {
            await applyTheme(page, theme);
            // Raster measurement includes the real selected gradient/tint.
            await expect
                .poll(() => measureBackdropTextContrast(page, selected))
                .toBeGreaterThanOrEqual(4.5);
            // The old Aurora's bar writes each screen's name.
            const activeLink = page.locator('.bar-tab.is-active').first();
            await expect(activeLink).toBeVisible();
            await expect(activeLink).toHaveText(/\S/);
            expect(
                await activeLink.evaluate(
                    (element) => getComputedStyle(element, '::after').content
                )
            ).toBe('none');
            await expect(
                page.locator('.rail-link-label, .rail-shortcut-label')
            ).toHaveCount(0);
        }

        await openBarTab(page, 'Sources');
        // S2-6: an account is the poster, with no source row under it — its
        // palest texts (a box's grey label, the faint line under the value)
        // stand where the row's muted URL stood.
        const poster = page.getByTestId('account-poster');
        const label = poster
            .getByTestId('account-server')
            .locator('.box__label');
        const detail = poster
            .getByTestId('account-connections')
            .locator('.box__detail');
        for (const theme of ['light', 'dark'] as const) {
            await applyTheme(page, theme);
            await expectTextContrast(label);
            await expectTextContrast(detail);
        }

        for (const width of [768, 390]) {
            await page.setViewportSize({ width, height: 844 });
            // Narrow, « Sources » stays in the bar, pinned (3B-COMPTES-VISIBLE;
            // Hugo, 3 Dec 2026 at 11:47), never under "More"; the M3U
            // playlists wait under "More", still one click away.
            await expect(
                page
                    .locator('.rail-pinned')
                    .getByRole('link', { name: 'Sources', exact: true })
            ).toBeVisible();
            await openBarMore(page);
            const panel = page.locator('#rail-more-panel');
            await expect(
                panel.getByRole('link', { name: 'M3U playlists', exact: true })
            ).toBeVisible();
            await expect(
                panel.getByRole('link', { name: 'Sources', exact: true })
            ).toHaveCount(0);
            await page.keyboard.press('Escape');
            await expect
                .poll(() =>
                    page.evaluate(
                        () => document.documentElement.scrollWidth <= innerWidth
                    )
                )
                .toBe(true);
        }
    } finally {
        await closeElectronApp(app);
    }
});
