import type { Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    goToDashboard,
    openGlobalRecent,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import {
    holdIpcChannel,
    launchElectronWithChannelHolds,
} from './ipc-channel-hold';
import {
    expectRendererReloadedOnRoute,
    reloadFromRenderer,
} from './renderer-reload.support';
import { xtreamPlaylistIdFromUrl } from './xtream-import-wait';

const recentChannel = 'DB_GET_RECENTLY_VIEWED';
const playlistRecentChannel = 'DB_GET_RECENT_ITEMS';

/** From the title's foot to the first chip's head: what a reader sees move. */
const titleToChips = (page: Page, title: string, chip: string) =>
    page.locator('app-content-hero').evaluate(
        (hero, [titlePart, chipPart]) => {
            const foot = hero.querySelector(titlePart);
            const head = hero.querySelector(`.details__tags ${chipPart}`);
            if (!foot || !head) throw new Error('No title or no chip');
            return (
                head.getBoundingClientRect().top -
                foot.getBoundingClientRect().bottom
            );
        },
        [title, chip]
    );

test('dashboard series, then movie details keep the detail skeleton through collection loading', async ({
    dataDir,
    request,
}, testInfo) => {
    test.setTimeout(240_000);
    await resetMockServers(request, ['xtream']);
    const app = await launchElectronWithChannelHolds(dataDir, [
        recentChannel,
        playlistRecentChannel,
    ]);
    const page = app.mainWindow;
    try {
        // `nouveautes` dates its series in epoch seconds, as real panels
        // do: the default mock's YYYY-MM-DD series never count as added,
        // and its films carry no wide image, so with TMDB off the series
        // being watched — whose list sent its backdrop (H26 4-8) — was
        // the only title the showcase could feature (27 Nov 2026).
        await addXtreamPortal(page, {
            username: 'nouveautes',
            password: 'nouveautes',
        });
        await waitForXtreamWorkspaceReady(page);
        const playlistId = xtreamPlaylistIdFromUrl(page.url());
        if (!playlistId) throw new Error('Xtream playlist route is missing');

        // The series first: alone in the history, it is the one that took
        // the whole showcase.
        for (const contentType of ['series', 'movie'] as const) {
            if (contentType === 'movie') {
                // The page loaded anew: no collection in its memory.
                await goToDashboard(page);
                await reloadFromRenderer(app);
                await expectRendererReloadedOnRoute(
                    page,
                    /\/workspace\/dashboard$/
                );
            }
            const title = await page.evaluate(
                async ({ id, type }) => {
                    const [item] = await window.electron.dbGetContent(id, type);
                    if (!item) throw new Error('Mock catalog has no title');
                    await window.electron.dbAddRecentItem(item.id, id);
                    if (type === 'movie') {
                        await window.electron.dbSavePlaybackPosition(id, {
                            contentXtreamId: item.xtream_id,
                            contentType: 'vod',
                            positionSeconds: 120,
                            durationSeconds: 7200,
                        });
                    }
                    return item.title;
                },
                { id: playlistId, type: contentType }
            );

            // The showcase features the newest additions, as the old Aurora's
            // did (Hugo, 17 Nov 2026 at 20:22): its button opens the title's
            // own page, never the resume collection.
            await goToDashboard(page);
            const heroAction = page.getByTestId(
                'dashboard-hero-primary-action'
            );
            await expect(heroAction).toHaveAttribute(
                'href',
                /\/workspace\/xtreams\/[^/]+\/(vod|series)\/[^/]+\/[^/]+$/
            );
            await heroAction.click();
            await page.waitForURL(
                /\/workspace\/xtreams\/[^/]+\/(vod|series)\/[^/]+\/[^/]+$/
            );
            await expect(page.locator('app-content-hero')).toBeVisible();
            await expect(
                page.locator(
                    '.skeleton-list, .skeleton-grid, .collection-header'
                )
            ).toHaveCount(0);
            await page.goBack();
            await page.waitForURL(/\/workspace\/dashboard$/);

            const entries = [
                {
                    name: 'rail',
                    action: page
                        .getByTestId('dashboard-continue-watching-rail-card')
                        .filter({ hasText: title })
                        .getByRole('link')
                        .first(),
                },
            ];
            for (const entry of entries) {
                await goToDashboard(page);
                await expect(entry.action).toHaveAttribute(
                    'href',
                    /\/global-recent$/
                );
                await entry.action.hover();
                const hold = await holdIpcChannel(app, recentChannel);
                await entry.action.click();
                await page.waitForURL(/\/workspace\/global-recent$/);
                await hold.waitUntilHeld();
                await expect(page.getByTestId('hero-skeleton')).toBeVisible();
                await expect(page.getByTestId('hero-skeleton')).toHaveCSS(
                    'opacity',
                    '1'
                );
                await expect(
                    page.locator(
                        '.skeleton-list, .skeleton-grid, .collection-header'
                    )
                ).toHaveCount(0);
                await testInfo.attach(`${contentType}-${entry.name}-loading`, {
                    body: await page.screenshot(),
                    contentType: 'image/png',
                });
                const greyGap = await titleToChips(
                    page,
                    '.skeleton--title',
                    '.skeleton--chip'
                );
                await hold.release();
                await expect(page.getByTestId('hero-skeleton')).toHaveCount(0);
                await expect(page.locator('app-content-hero')).toContainText(
                    title
                );
                // The chips come where their grey ones stood: the sheet
                // opens them with « Séries › Drame », which the skeleton
                // forgot, and a series' one kept the place of a star long
                // gone from under its title.
                await expect(page.getByTestId('detail-category')).toBeVisible();
                await expect(page.getByTestId('hero-pending-chip')).toHaveCount(
                    0
                );
                // Polled: the parts of the head may still be gliding.
                await expect
                    .poll(async () =>
                        Math.abs(
                            (await titleToChips(
                                page,
                                '.details__heading',
                                'app-meta-chip'
                            )) - greyGap
                        )
                    )
                    .toBeLessThanOrEqual(1);
                await testInfo.attach(`${contentType}-${entry.name}-loaded`, {
                    body: await page.screenshot(),
                    contentType: 'image/png',
                });
                await page.goBack();
                await page.waitForURL(/\/workspace\/dashboard$/);
            }

            // Opening the collection itself still uses its own loader: the
            // history's grey rows under « Tout » (T16), a list or a grid else.
            // On the way back above, when a frame comes before the router
            // moves, the page being left reads this account's rows and keeps
            // them for its next visit (`CollectionLastVisitService`), which
            // opens on them, no grey row. Once that page is gone, for it
            // would read them again, the history is told as changed: they are
            // outdated, and the next visit reads first.
            await expect(
                page.locator('app-unified-collection-page')
            ).toHaveCount(0);
            await page.evaluate(() => {
                window.dispatchEvent(new Event('iptvnator-history-changed'));
            });
            const hold = await holdIpcChannel(app, playlistRecentChannel);
            await openGlobalRecent(page);
            await hold.waitUntilHeld();
            await expect(
                page.locator(
                    '.skeleton-list, .skeleton-grid, .hist-list--skeleton'
                )
            ).toBeVisible();
            await expect(page.getByTestId('hero-skeleton')).toHaveCount(0);
            await hold.release();
        }
    } finally {
        await closeElectronApp(app);
    }
});
