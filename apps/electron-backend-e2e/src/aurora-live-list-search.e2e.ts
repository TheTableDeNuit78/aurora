import type { Locator, Page } from '@playwright/test';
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
// Direct's « Rechercher dans cette liste… » (C70 A, Hugo, 18 Nov 2026 at
// 20:05: « La loupe permettrait de rechercher des choses dans tout, dans
// film, dans série »; notes/ecrans-ancien/direct.md § 6, :361-364,
// :486-487). The old field heads the toolbar, before « Rafraîchir », and
// filters the tiles where they are; in a category it heads the list on the
// left. It is Films' field — the same look, from the same mixin — and the
// bar keeps its own term, for the whole account.
// ---------------------------------------------------------------------------

/** What makes the field look as it does, read from the page. */
async function fieldLook(field: Locator) {
    return field.evaluate((input) => {
        const style = getComputedStyle(input);
        const box = input.getBoundingClientRect();
        return {
            background: style.backgroundColor,
            border: `${style.borderTopWidth} ${style.borderTopStyle} ${style.borderTopColor}`,
            fontSize: style.fontSize,
            height: Math.round(box.height),
            paddingLeft: style.paddingLeft,
            radius: style.borderTopLeftRadius,
        };
    });
}

function header(page: Page): Locator {
    return page.locator(
        'app-workspace-shell-header .search-field input[type="search"]'
    );
}

test.describe("Aurora: Direct's « Rechercher dans cette liste… »", () => {
    test("heads the toolbar, filters the tiles in place, and heads a category's list", async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(240_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        try {
            await page.setViewportSize({ width: 1600, height: 900 });
            await addXtreamPortal(page);
            await waitForXtreamWorkspaceReady(page);

            // Films' field, the reference.
            await page.getByTestId('bar-tab-movies').click();
            const filmsField = page.locator(
                'app-category-content-view [data-test-id="catalog-list-search"]'
            );
            await expect(filmsField).toBeVisible({ timeout: 30_000 });
            const filmsLook = await fieldLook(filmsField);
            // The old field's height, measured on the old Direct (rows
            // 213-251 of 125224.png): its page's 14px/1.5 plus 8px + 1px.
            expect(filmsLook.height).toBe(39);

            await page.getByTestId('bar-tab-live').click();
            await expect(page).toHaveURL(/\/live(\?|$)/);
            const tiles = page.locator(
                'app-grid-list.live-all-items-grid mat-card'
            );
            await expect(tiles.first()).toBeVisible({ timeout: 30_000 });
            const toolbar = page.locator('app-live-showcase-toolbar');
            const field = toolbar.locator(
                '[data-test-id="catalog-list-search"]'
            );

            // First in the toolbar, left of « Rafraîchir », Films' look.
            expect(
                await toolbar.evaluate(
                    (bar) => bar.firstElementChild?.tagName ?? ''
                )
            ).toBe('APP-LIVE-LIST-SEARCH');
            await expect(field).toHaveAttribute(
                'placeholder',
                'Search this list…'
            );
            const fieldBox = (await field.boundingBox()) ?? {
                x: 0,
                width: 0,
            };
            const refreshBox = (await page
                .getByTestId('live-refresh')
                .boundingBox()) ?? { x: 0 };
            expect(fieldBox.width).toBeGreaterThanOrEqual(140);
            expect(fieldBox.width).toBeLessThanOrEqual(320);
            expect(fieldBox.x + fieldBox.width).toBeLessThan(refreshBox.x);
            expect(await fieldLook(field)).toEqual(filmsLook);
            await page.screenshot({
                path: test.info().outputPath('direct-barre-champ.png'),
            });

            // The tiles, filtered where they are: one channel's name.
            const all = await tiles.count();
            expect(all).toBeGreaterThan(1);
            const name = (await tiles.first().getAttribute('title')) ?? '';
            expect(name).not.toBe('');
            await field.fill(name);
            await expect
                .poll(() => new URL(page.url()).searchParams.get('q'))
                .toBe(name);
            await expect(tiles.first()).toHaveAttribute('title', name);
            await expect
                .poll(async () => {
                    const titles = await tiles.evaluateAll((cards) =>
                        cards.map((card) => card.getAttribute('title') ?? '')
                    );
                    return (
                        titles.length < all &&
                        titles.every((title) =>
                            title.toLowerCase().includes(name.toLowerCase())
                        )
                    );
                })
                .toBe(true);
            await expect(
                page.locator('app-live-stream-layout .sidebar')
            ).toHaveCount(0);
            await expect(header(page)).toHaveValue('');
            await page.screenshot({
                path: test.info().outputPath('direct-champ-filtre.png'),
            });

            await field.fill('');
            await expect.poll(() => tiles.count()).toBe(all);

            // A category keeps the page (C63 A, Hugo, 18 Nov 2026 at 12:55):
            // the toolbar's field, its own tiles, no list yet.
            const tileTitles = () =>
                tiles.evaluateAll((cards) =>
                    cards.map((card) => card.getAttribute('title') ?? '')
                );
            const everything = (await tileTitles()).join('|');
            await page
                .locator('app-workspace-context-panel .category-item:visible')
                .nth(1)
                .click();
            const sidebar = page.locator('app-live-stream-layout .sidebar');
            await expect
                .poll(async () => (await tileTitles()).join('|'))
                .not.toBe(everything);
            await expect(tiles.first()).toBeVisible();
            await expect(field).toBeVisible();
            await expect(sidebar).toHaveCount(0);

            // A tile plays its channel: the same field heads its list, on
            // the left.
            await tiles.first().click();
            await expect(sidebar).toBeVisible({ timeout: 20_000 });
            const rows = sidebar.getByTestId('channel-item');
            await expect(rows.first()).toBeVisible({ timeout: 20_000 });
            expect(
                await sidebar.evaluate(
                    (column) =>
                        column.querySelector(':scope > .sidebar-header')
                            ?.nextElementSibling?.tagName ?? ''
                )
            ).toBe('APP-LIVE-LIST-SEARCH');
            const listField = sidebar.locator(
                '[data-test-id="catalog-list-search"]'
            );
            await expect(listField).toHaveValue('');
            const { fontSize, paddingLeft, radius } =
                await fieldLook(listField);
            expect({ fontSize, paddingLeft, radius }).toEqual({
                fontSize: filmsLook.fontSize,
                paddingLeft: filmsLook.paddingLeft,
                radius: filmsLook.radius,
            });
            const first = (
                (await rows.first().locator('.channel-name').textContent()) ??
                ''
            ).trim();
            expect(first).not.toBe('');
            await listField.fill(first);
            await expect
                .poll(() => new URL(page.url()).searchParams.get('q'))
                .toBe(first);
            await expect(rows.first().locator('.channel-name')).toHaveText(
                first
            );
            // Every row left carries the term.
            await expect
                .poll(async () =>
                    (
                        await rows.locator('.channel-name').allTextContents()
                    ).every((row) =>
                        row.toLowerCase().includes(first.toLowerCase())
                    )
                )
                .toBe(true);
            await page.screenshot({
                path: test.info().outputPath('direct-categorie-champ.png'),
            });
            await expect(header(page)).toHaveValue('');
        } finally {
            await closeElectronApp(app);
        }
    });
});
