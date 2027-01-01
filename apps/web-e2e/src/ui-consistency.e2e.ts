import type { Page } from '@playwright/test';
import { join } from 'node:path';
import { slideColumn } from './column-slide.helpers';
import { expect, test } from './fixtures';
import { pressTab } from './e2e-helpers';
import { expectNavigationFocus } from './navigation-focus.fixture';
import {
    addXtreamPortal,
    interceptXtreamRequests,
    MOCK_SERVER,
} from './xtream-series-playback.fixture';
import {
    addCollisionFavorite,
    collisionItems,
    interceptCollidingXtreamItems,
} from './xtream-collection-helpers';
import {
    expectCollectionFits,
    expectWorkspaceHeaderFits,
    rasterTextContrast,
    selectUiLanguage,
} from './ui-consistency.fixture';
import { openAddPlaylist, openBarTab } from './workspace-bar.helpers';
import { playXtreamLiveChannel } from './xtream-live-channel.helpers';

test.beforeEach(async ({ page }) => {
    await page.route(/^https:\/\//, (route) => route.abort());
    await interceptXtreamRequests(page);
    await page.goto('/');
});

/**
 * What a column of channels holds, its first row's parts, and Direct's column
 * of categories, which slides with it; read in the page.
 */
const channelColumn = () => {
    const box = (selector: string): DOMRect =>
        document.querySelector(selector)?.getBoundingClientRect() ??
        new DOMRect();
    const width = (selector: string): number =>
        Math.round(box(`.sidebar ${selector}`).width);
    const category = box('.context-panel .category-item');
    return {
        categories: [category.width, category.top].map(Math.round),
        title: Math.round(
            box('.sidebar .category-title').left -
                box('.sidebar .sidebar-header').left
        ),
        header: width('.sidebar-header'),
        list: width(':is(app-portal-channels-list, app-global-favorites-list)'),
        logo: width('.channel-list-item .channel-logo-shell'),
        end: width('.channel-list-item .epg-time:last-child'),
    };
};

/**
 * `press` folds the column and brings it back — the bar's button, or the
 * page's own: a collection has none in the bar. It slides, what it holds
 * keeps the width it had. Before, the rows followed it, under the
 * widths where they lose their logo and their times
 * (3R-DIRECT-COLONNE-GLISSE-RANGEES-SAUTENT-F5, 22 Dec 2026); Direct's
 * categories were crushed and its title jumped aside
 * (3R-DIRECT-CATEGORIES-ECRASEES-REPLI-F5).
 */
async function expectColumnSlidesAlone(
    page: Page,
    host: string,
    name: string,
    press: string
) {
    const column = `${host} > .sidebar`;
    const row = page.locator(`${column} .channel-list-item`).first();
    await expect(row).toBeVisible();
    // Dragged, the column hands its width to one block: inherited by the
    // rows, it restyled each of them, for nearly twice the cost.
    await expect.soft(row).toHaveCSS('--resizable-width', '0px');
    const open = await page.evaluate(channelColumn);
    expect(open.logo).toBeGreaterThan(0);
    const toggle = page.locator(press);
    await expect(toggle).toBeVisible();
    for (const step of ['repliee', 'rouverte']) {
        expect
            .soft(
                await slideColumn(
                    page,
                    column,
                    `${name}-COLONNE-${step}`,
                    toggle,
                    channelColumn
                )
            )
            .toEqual(open);
    }
    return open;
}

test('@ui @xtream selected channel text stays readable on actual theme gradients', async ({
    page,
}, testInfo) => {
    await addXtreamPortal(page, { username: 'epg', password: 'epg' });
    await page.getByRole('link', { name: 'Live TV', exact: true }).click();
    await page
        .locator('.context-panel .category-item')
        .filter({ hasText: 'EPG Focus' })
        .click();
    await page.route(`${MOCK_SERVER}/live/**`, (route) =>
        route.fulfill({ status: 503, body: 'Fictional unavailable stream' })
    );
    // C63 A (Hugo, 18 Nov 2026 at 12:55): a category of Direct shows its
    // channels as tiles until one plays; the list, and its selected row,
    // come with the first channel played.
    await playXtreamLiveChannel(page);
    const selected = page.locator('.channel-list-item.active').first();
    await expect(selected.locator('.epg-title')).toBeVisible();
    for (const hover of [false, true]) {
        if (hover) await selected.hover();
        else await page.mouse.move(0, 0);
        for (const selector of ['.channel-name', '.epg-title', '.epg-time']) {
            const text = selected.locator(selector).first();
            await expect
                .poll(() => rasterTextContrast(text), {
                    message: `${selector} selected hover=${hover}`,
                })
                .toBeGreaterThanOrEqual(4.5);
        }
    }
    await page.screenshot({
        path: testInfo.outputPath('channel.png'),
    });

    // The column's 400px, less its 8px of padding and 1px of border; the
    // header runs across the padding.
    const { categories, header, list, end } = await expectColumnSlidesAlone(
        page,
        'app-live-stream-layout',
        'DIRECT',
        'app-workspace-shell-header .header-sidebar-toggle'
    );
    expect({ header, list }).toEqual({ header: 399, list: 391 });
    expect(end).toBeGreaterThan(0);
    expect(categories[0]).toBeGreaterThan(200);
});

test('@ui @m3u navigation uses one font and one size across native group and provider buttons', async ({
    page,
}) => {
    await page.route(
        /^https?:\/\/(?:channel\.icons\.url|example\.channels|xml-url)\//,
        (route) => route.abort()
    );
    await openAddPlaylist(page);
    const dialog = page.locator('mat-dialog-container');
    await dialog.getByRole('radio', { name: /M3U file/i }).click();
    await page.setInputFiles(
        'input[type=file]',
        join(__dirname, 'fixtures/test.m3u')
    );
    await dialog
        .getByRole('button', { name: 'Add playlist', exact: true })
        .click();
    await page.waitForURL(/\/all$/);
    await openBarTab(page, 'Groups');
    const m3u = page.locator('.group-nav-item:not(.selected)').first();
    await expect(m3u).toBeVisible();
    const family = await page
        .locator('body')
        .evaluate((el) => getComputedStyle(el).fontFamily);
    await expect(m3u).toHaveCSS('font-family', family);
    await expect(m3u).toHaveCSS('font-size', '14px');
    await expect(m3u).toHaveCSS('font-weight', '500');
    await addXtreamPortal(page, { username: 'minimal', password: 'minimal' });
    const provider = page.locator('.category-item:not(.selected)').first();
    await expect(provider).toHaveCSS('font-family', family);
    await expect(provider).toHaveCSS('font-size', '14px');
    // The categories' column is the old Aurora's for every account (#3306):
    // plain, the chosen one alone in bold (`_showcase-category-button.scss`).
    await expect(provider).toHaveCSS('font-weight', '400');
});

test('@ui @a11y @m3u group keyboard focus shares the selected edge in Aurora', async ({
    page,
    browserName,
}, testInfo) => {
    await openAddPlaylist(page);
    const dialog = page.locator('mat-dialog-container');
    await dialog.getByRole('radio', { name: /M3U file/i }).click();
    await dialog.locator('input[type=file]').setInputFiles({
        name: 'synthetic-focus.m3u',
        mimeType: 'audio/x-mpegurl',
        buffer: Buffer.from(
            '#EXTM3U\n#EXTINF:-1 group-title="Newsroom",Aurora\nhttps://media.example.test/news\n#EXTINF:-1 group-title="Culture",Civic\nhttps://media.example.test/culture\n'
        ),
    });
    await dialog
        .getByRole('button', { name: 'Add playlist', exact: true })
        .click();
    await page.waitForURL(/\/all$/);
    await openBarTab(page, 'Groups');
    const group = page.locator('.group-nav-item').first();
    await group.click();
    await expect(group).toHaveAttribute('aria-current', 'true');
    await group.focus();
    await pressTab(page, browserName);
    await pressTab(page, browserName, 'backward');
    await expectNavigationFocus(group);
    await expect
        .poll(() => rasterTextContrast(group.locator('.nav-item-label')))
        .toBeGreaterThanOrEqual(4.5);
    await page.screenshot({
        path: testInfo.outputPath('group-focus.png'),
        animations: 'disabled',
    });
    await page.locator('.group-nav-item').nth(1).click();
    await group.click();
    expect(await group.evaluate((el) => el.matches(':focus-visible'))).toBe(
        false
    );
});

test('@ui @collections all content filters and actions fit localized narrow panes', async ({
    page,
    request,
}, testInfo) => {
    test.setTimeout(120_000);
    const categories = await interceptCollidingXtreamItems(
        page,
        request,
        MOCK_SERVER
    );
    await addXtreamPortal(page, { username: 'minimal', password: 'minimal' });
    for (const item of collisionItems)
        await addCollisionFavorite(page, item, categories[item.type]);
    const playlistPath = new URL(page.url()).pathname.replace(
        /\/(live|series|vod).*$/,
        ''
    );
    // Aurora ships English and French only (Hugo, 16 nov. 2026).
    for (const locale of ['en', 'fr'] as const) {
        await page.setViewportSize({ width: 1440, height: 1000 });
        await selectUiLanguage(page, locale);
        await page.goto(`${playlistPath}/favorites?scope=all&contentType=live`);
        // Favourites open on the old app's « Tout » pill; the channels' list
        // and player live on « Chaînes » (T14 F4).
        const pills = page.locator('.fav-pills .fav-pill');
        await expect(pills).toHaveCount(4);
        await page.locator('.fav-pill[data-pill="live"]').click();
        await expect(page.locator('app-unified-live-tab')).toBeVisible();
        if (locale === 'en') {
            const { list } = await expectColumnSlidesAlone(
                page,
                'app-unified-live-tab',
                'FAVORIS',
                '.collection-sidebar-toggle'
            );
            expect(list).toBe(351);
        }
        for (const width of [1440, 900, 620, 390]) {
            await page.setViewportSize({ width, height: 1000 });
            await expectCollectionFits(page);
            await expectWorkspaceHeaderFits(page);
            if (width <= 640) {
                const tab = page.locator('app-unified-live-tab');
                await expect(tab).toHaveCSS('flex-direction', 'column');
                const rail = await tab.locator('.sidebar').boundingBox();
                const player = await tab
                    .locator('.content-container')
                    .boundingBox();
                expect(rail).not.toBeNull();
                expect(player).not.toBeNull();
                expect(player!.y).toBeGreaterThanOrEqual(
                    rail!.y + rail!.height - 1
                );
            }
            await page.screenshot({
                path: testInfo.outputPath(`collection-${locale}-${width}.png`),
            });
        }
    }
});

test('@ui @xtream PWA selected movie and series categories retain their pane titles', async ({
    page,
    request,
}) => {
    await addXtreamPortal(page, { username: 'minimal', password: 'minimal' });
    for (const label of ['Movies', 'Series']) {
        const action =
            label === 'Movies' ? 'get_vod_categories' : 'get_series_categories';
        const response = await request.get(
            `${MOCK_SERVER}/player_api.php?username=minimal&password=minimal&action=${action}`
        );
        const [rawCategory] = (await response.json()) as Array<{
            category_id: string;
            category_name: string;
        }>;
        await page.getByRole('link', { name: label, exact: true }).click();
        const category = page.locator(
            `.context-panel .category-item[data-category-id="${rawCategory.category_id}"]`
        );
        const name = rawCategory.category_name;
        await expect(category.locator('.nav-item-label')).toHaveText(name);
        await category.click();
        await expect(
            page.locator('.category-content-header .category-title')
        ).toHaveText(name);
        await page.setViewportSize({ width: 390, height: 844 });
        await expect(
            page.locator('.category-content-header .category-title')
        ).toHaveText(name);
        await page.setViewportSize({ width: 1440, height: 1000 });
    }
});
