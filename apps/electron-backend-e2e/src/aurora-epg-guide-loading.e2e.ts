import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';

// ---------------------------------------------------------------------------
// #16 (found on 19 Nov 2026 at 21:11, Hugo's rule of 19:14: « on corrige les
// defauts quand on les croisent »): IPTVnator drew a row's loading skeletons
// 24px from the start of its lane — midnight. The guide opens scrolled to
// now, so outside the first hour of the day nobody saw a row loading. The
// `guidelent` account never answers the schedule request
// (`get_simple_data_table`), so the rows stay loading while this runs.
// ---------------------------------------------------------------------------

test.describe('Aurora: the TV guide shows its rows loading (#16)', () => {
    test('draws the loading skeletons where the guide is scrolled, beside the channels', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(240_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        try {
            await page.setViewportSize({ width: 1600, height: 1000 });
            await addXtreamPortal(page, {
                username: 'guidelent',
                password: 'guidelent',
            });
            await waitForXtreamWorkspaceReady(page);
            await page.getByTestId('bar-tab-live').click();
            await expect(page).toHaveURL(/\/live(\?|$)/);
            const tiles = page.locator(
                'app-grid-list.live-all-items-grid mat-card'
            );
            await expect(tiles.first()).toBeVisible({ timeout: 30_000 });

            await tiles.first().click();
            const shortcut = page.getByTestId('xtream-epg-guide');
            await expect(shortcut).toBeEnabled({ timeout: 30_000 });
            await shortcut.click();
            const guide = page.locator('app-epg-guide');
            const skeleton = guide
                .locator('app-epg-guide-row .epg-guide-row__skeleton')
                .first();
            await expect(skeleton).toBeInViewport({ timeout: 15_000 });

            // #17: while the schedule loads, the top of the guide draws the
            // title's skeleton, not « No programme information ».
            const nowPlaying = page.locator('app-epg-guide-now-playing');
            await expect(
                nowPlaying.locator('.now-playing__title--loading')
            ).toBeVisible();
            await expect(
                nowPlaying.getByRole('status', { name: 'Loading' })
            ).toBeVisible();
            await expect(nowPlaying).not.toContainText(
                'No programme information'
            );

            // The content frame slides into place (180 ms, IPTVnator's
            // `LayoutSlideDirective`) as the guide hides the channel list: the
            // capture waits for it, or it shows the page half-way.
            await expect(page.locator('.layout-slide-active')).toHaveCount(0);
            await page.mouse.move(8, 990);
            await page.screenshot({
                path: test.info().outputPath('guide-chargement.png'),
            });
        } finally {
            await closeElectronApp(app);
        }
    });
});
