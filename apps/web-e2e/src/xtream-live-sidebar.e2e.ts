import { expect, test } from './fixtures';
import { configureMockProviderBackend } from './provider-target-route';
import {
    addXtreamPortal,
    DEFAULT_PASSWORD,
    DEFAULT_USERNAME,
    interceptXtreamRequests,
    MOCK_SERVER,
} from './xtream-series-playback.fixture';
import { playXtreamLiveChannel } from './xtream-live-channel.helpers';

test.use({ serviceWorkers: 'block' });

test('@xtream each live category opens its tiles at their top, and folded categories keep keyboard focus when returning to All Items', async ({
    page,
    request,
}, testInfo) => {
    test.setTimeout(90_000);
    await request.post(
        `${MOCK_SERVER}/reset?username=${DEFAULT_USERNAME}&password=${DEFAULT_PASSWORD}`
    );
    await configureMockProviderBackend(page);
    await page.goto('/');
    await interceptXtreamRequests(page);
    await addXtreamPortal(page);
    await page.goto(page.url().replace(/\/vod.*$/, '/live'));
    const liveUrl = page.url();

    await test.step('each live category opens its tiles at their top', async () => {
        // The grid kept its scroll from one category to the next (20 Nov 2026 at
        // 00:15, 4 084px): a category, as Films' does, opens at the top. Both
        // categories scroll, so the browser's own clamp cannot bring it to 0.
        await page.setViewportSize({ width: 1280, height: 600 });
        const categories = page.locator('.context-panel .category-item');
        const tiles = page.locator('#live-channel-tiles');
        const firstTile = tiles.locator('mat-card.grid-card--tile').first();
        const overflow = () =>
            tiles.evaluate((el) => el.scrollHeight - el.clientHeight);
        const scrollTop = () => tiles.evaluate((el) => el.scrollTop);

        await categories.nth(0).click();
        await expect(firstTile).toBeVisible();
        await expect.poll(overflow).toBeGreaterThan(200);
        await tiles.evaluate((el) => el.scrollTo({ top: el.scrollHeight }));
        await expect.poll(scrollTop).toBeGreaterThan(200);

        await categories.nth(1).click();
        await expect(categories.nth(1)).toHaveClass(/selected|active/);
        await expect(firstTile).toBeVisible();
        await expect.poll(overflow).toBeGreaterThan(200);
        await expect.poll(scrollTop).toBe(0);
    });

    await test.step('folded live categories keep keyboard focus when returning to All Items', async () => {
        await page.setViewportSize({ width: 1280, height: 720 });
        await page.goto(liveUrl);

        // C63 A (Hugo, 18 Nov 2026 at 12:55): a category keeps Direct's tiles
        // until a channel plays. Folding the categories there hands the focus to
        // the tiles' own way back, as All Items did before.
        await page.locator('.context-panel .category-item').first().click();
        await expect(page.locator('.live-all-items-content')).toBeVisible();
        await page
            .getByRole('button', { name: 'Hide categories', exact: true })
            .click();
        await expect(
            page.getByRole('button', { name: 'Show categories', exact: true })
        ).toBeFocused();
        await expect(page.locator('.live-all-items-content')).toBeVisible();

        // Folded, the old toolbar stays whole over the tiles (20 Nov 2026 at
        // 00:25, the field alone was left): the old app never folded its bar.
        await page.screenshot({
            path: testInfo.outputPath('folded-toolbar.png'),
        });
        const toolbar = page.locator(
            '.live-all-items-content > app-live-showcase-toolbar'
        );
        await expect(toolbar).toBeVisible();
        for (const part of [
            'catalog-list-search',
            'live-sort-select',
            'live-refresh',
            'live-manage-categories',
            'live-result-count',
        ]) {
            await expect(
                toolbar.locator(`[data-test-id="${part}"]`)
            ).toBeVisible();
        }

        // A channel playing brings the list, its header the category dropdown.
        // Returning to All Items through it keeps the list (the channel still
        // plays) and the focus on the dropdown, now titled All items.
        await playXtreamLiveChannel(page);
        const dropdown = page.getByRole('button', { name: 'Choose category' });
        await dropdown.press('Enter');
        await page
            .getByRole('dialog')
            .locator('.category-item--selected')
            .press('Enter');

        await expect(page.getByRole('dialog')).toBeHidden();
        await expect(dropdown).toBeFocused();
        await expect(dropdown).toContainText('All items');
        await expect(
            page
                .locator('app-live-stream-layout [data-test-id="channel-item"]')
                .first()
        ).toBeVisible();

        // Ctrl+B hands the focus to the way back while the list still slides:
        // its tooltip opened where it stood then, over the picture, and stayed
        // there until a click (24 Dec 2026).
        await page.keyboard.press('Control+b');
        await expect(
            page.locator('.content-container > .sidebar-restore')
        ).toBeFocused();
        // Folded, the sidebar keeps its 1px transparent border.
        const sidebar = page.locator('app-live-stream-layout .sidebar');
        await expect
            .poll(async () => (await sidebar.boundingBox())?.width ?? -1)
            .toBeLessThanOrEqual(1);
        await page.screenshot({
            path: testInfo.outputPath('direct-panneaux-replies.png'),
        });
        await expect(page.locator('.mat-mdc-tooltip-panel')).toHaveCount(0);
    });
});
