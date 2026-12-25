import {
    addXtreamPortal,
    channelItemByTitle,
    clickCategoryByNameExact,
    clickFirstGridListCard,
    closeElectronApp,
    defaultXtreamPassword,
    defaultXtreamUsername,
    expect,
    goToDashboard,
    launchElectronApp,
    openWorkspaceSection,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import {
    addCurrentDetailToFavorites,
    goBackFromDetail,
    toggleFavoriteForChannel,
} from './dashboard-e2e-flows';
import {
    collectCompositedLayers,
    describeBackdropFilterLayers,
    describeLayerSize,
    findOversizedClipMasks,
    measureContentArea,
    routeDeterministicArtwork,
} from './performance/compositing-probe';
import {
    fetchXtreamLiveFixture,
    fetchXtreamSeriesFixture,
    fetchXtreamVodFixture,
    getXtreamTitle,
} from './portal-mock-fixtures';

test.describe('Compositing budget', () => {
    // A `border-radius` on the content scroller made Blink clip every
    // composited effect inside it (the rail chevrons' and hero controls'
    // backdrop filters, running animations) through a synthesized mask layer
    // the size of the whole content area: ~24 MB of tile memory each at 2x,
    // a dozen on the dashboard, which took the renderer past Chromium's tile
    // budget ("tile memory limits exceeded") and left blank tiles while
    // scrolling. The corner is painted instead (workspace shell contract).
    // Blink synthesizes the masks while layerizing, before any GPU work:
    // under `--disable-gpu` (the Linux CI launch, software compositing and
    // raster) the controls are still composited and the old radius still
    // produced seven masks, so the check guards the same path everywhere.
    test('synthesizes no content-area-sized clip masks on the dashboard, the detail pages and Live TV', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(120_000);
        await resetMockServers(request, ['xtream']);
        const credentials = {
            password: defaultXtreamPassword,
            username: defaultXtreamUsername,
        };
        const live = await fetchXtreamLiveFixture(request, credentials);
        const vod = await fetchXtreamVodFixture(request, credentials);
        const series = await fetchXtreamSeriesFixture(request, credentials);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;

        try {
            await routeDeterministicArtwork(page);
            const cdp = await app.electronApp.context().newCDPSession(page);
            const clipMasks = async () => {
                const area = await measureContentArea(page);
                const layers = await collectCompositedLayers(cdp, page);
                return {
                    backdropFilterLayers: await describeBackdropFilterLayers(
                        cdp,
                        layers
                    ),
                    masks: findOversizedClipMasks(layers, area).map(
                        describeLayerSize
                    ),
                };
            };

            await addXtreamPortal(page);
            await waitForXtreamWorkspaceReady(page);
            await openWorkspaceSection(page, 'Live TV');
            await clickCategoryByNameExact(page, live.categoryName);
            await toggleFavoriteForChannel(page, getXtreamTitle(live.items[0]));
            // A category keeps its tiles (C63 A); the list comes as one plays.
            const channel = channelItemByTitle(
                page,
                getXtreamTitle(live.items[0])
            ).first();
            await expect(channel).toBeVisible();
            expect((await clipMasks()).masks, 'Live TV').toEqual([]);
            await channel.click();
            await expect(
                page.getByTestId('channel-item').first()
            ).toBeVisible();
            expect(
                (await clipMasks()).masks,
                'Live TV, a channel playing'
            ).toEqual([]);
            const guideShortcut = page.getByTestId('xtream-epg-guide');
            await guideShortcut.click();
            await expect(page.locator('app-epg-guide')).toBeVisible();
            expect((await clipMasks()).masks, 'Xtream programme guide').toEqual(
                []
            );
            await guideShortcut.click();

            await page
                .getByRole('link', { exact: true, name: 'Movies' })
                .click();
            await clickCategoryByNameExact(page, vod.categoryName);
            await clickFirstGridListCard(page);
            await expect(
                page.locator('app-content-hero .hero__backdrop-image')
            ).toBeVisible({ timeout: 20_000 });
            await addCurrentDetailToFavorites(page);
            // A click Playwright retries scrolls the sheet: each retry forces
            // `scrollIntoView` (end, then center, then start), and the
            // sheet's `scroll-padding-top` makes « center » about 95px. Under
            // load the star's first try can miss (21 Dec 2026: 3 runs of 20
            // at 5 workers, the sheet 75-95px down). Past its mark
            // (`.shell__bar-mark`) the sheet rightly gives the bar its veil
            // back, and the bar never clears: the probe reads the sheet as it
            // opens, at its top. How far it had gone is noted.
            const sheet = page.locator('app-portal-detail-shell');
            const scrolled = await sheet.evaluate((host) => {
                const top = host.scrollTop;
                host.scrollTo({ top: 0 });
                return top;
            });
            test.info().annotations.push({
                description: `${scrolled}px`,
                type: 'movie detail scrolled before the probe',
            });
            // A sheet opens a frame before its image is known to be under
            // the bar (`SheetUnderBarService`): the bar and the band where
            // Back hangs (`:host(.back-band)::after`) are born blurred, then
            // clear over 220ms. The star is pressed sooner than that: the
            // probe read the band in the middle of its fade (19 Dec 2026,
            // « 1264x38 — ::after »). Read once both are clear; a blur that
            // stays never gets there.
            const bar = page.locator('app-workspace-shell-rail');
            await expect(bar).toHaveClass(/\bback-band--clear\b/);
            await expect
                .poll(
                    () =>
                        bar.evaluate((host) => {
                            const rail = host.querySelector('.app-rail');
                            return {
                                band: getComputedStyle(host, '::after')
                                    .backdropFilter,
                                bar:
                                    rail &&
                                    getComputedStyle(rail).backdropFilter,
                            };
                        }),
                    { message: 'movie detail: no blur left under the bar' }
                )
                .toEqual({ band: 'none', bar: 'none' });
            const movie = await clipMasks();
            // The old Aurora's detail actions are flat (94b0c2ede, 20 Nov
            // 2026): no blur behind them, so no backdrop-filtered layer — a
            // blur coming back would cost one per button. The dashboard
            // below still proves the probe counts such layers.
            expect(movie.backdropFilterLayers, 'movie detail').toEqual([]);
            expect(movie.masks, 'movie detail').toEqual([]);
            await goBackFromDetail(page);

            await page
                .getByRole('link', { exact: true, name: 'Series' })
                .click();
            await clickCategoryByNameExact(page, series.categoryName);
            await clickFirstGridListCard(page);
            await expect(page.locator('app-content-hero')).toBeVisible({
                timeout: 20_000,
            });
            await addCurrentDetailToFavorites(page);
            expect((await clipMasks()).masks, 'series detail').toEqual([]);

            await goToDashboard(page);
            await expect(page.getByTestId('dashboard-hero')).toBeVisible({
                timeout: 20_000,
            });
            await expect(
                page.getByTestId('dashboard-xtream-recently-added-rail')
            ).toBeVisible({ timeout: 20_000 });
            const dashboard = await clipMasks();
            // The composited effects this guards: every rail has two
            // backdrop-filtered chevrons, the hero its controls. Without this
            // the mask check would pass on a page with nothing to clip.
            expect(dashboard.backdropFilterLayers, 'dashboard').not.toEqual([]);
            expect(dashboard.masks, 'dashboard').toEqual([]);
            await cdp.detach();
        } finally {
            await closeElectronApp(app);
        }
    });
});
