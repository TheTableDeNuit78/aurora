import type { Locator } from '@playwright/test';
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
// C61 2 B (Hugo, 18 Nov 2026 at 12:55: « C61 1 B /2 B /3 A »): the old
// toolbar's grid / list pill (`films.md` § 2.2 point 5, § 5.4) and its list
// row (`CatalogRow`, § 4, § 6 bis: 56px high, 8px apart, the 34 × 46 cover,
// the name as served, the year, « ★ 7.3 », the star) — Films and Series apart.
// ---------------------------------------------------------------------------

async function box(locator: Locator) {
    const found = await locator.boundingBox();
    expect(found).not.toBeNull();
    return found as NonNullable<typeof found>;
}

test.describe('The list view of Films and Series (C61 2 B)', () => {
    test('lays Films out in rows from the pill, Series apart, a row opening its film', async ({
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
            await page.getByTestId('bar-tab-movies').click();
            await expect(page).toHaveURL(/\/vod/);

            const grid = page.locator(
                'app-grid-list.category-content-grid--showcase'
            );
            const cards = grid.locator('mat-card');
            await expect(cards.first()).toBeVisible({ timeout: 30_000 });
            const pillGrid = page.getByTestId('catalog-view-grid');
            const pillList = page.getByTestId('catalog-view-list');
            await expect(pillGrid).toHaveAttribute('aria-pressed', 'true');
            // The e2e app speaks English: « Vue grille », « Vue liste » in French.
            await expect(pillGrid).toHaveAttribute('aria-label', 'Grid view');
            await expect(pillList).toHaveAttribute('aria-label', 'List view');

            // In the old order: after « Catégories », before « Masquer les vus ».
            const categoriesBox = await box(
                page.getByTestId('catalog-manage-categories')
            );
            const pill = page.getByTestId('catalog-view-toggle');
            const pillBox = await box(pill);
            expect(pillBox.x).toBeGreaterThan(categoriesBox.x);
            expect(
                await pill.evaluate((element) => {
                    const style = getComputedStyle(element);
                    return [style.paddingTop, style.borderTopLeftRadius];
                })
            ).toEqual(['4px', '999px']);

            await pillList.click();
            await expect(pillList).toHaveAttribute('aria-pressed', 'true');
            // The chosen one in the old `--accent-texte` (#957bff), bolder.
            expect(
                await pillList.evaluate((element) => {
                    const style = getComputedStyle(element);
                    return [style.color, style.fontWeight];
                })
            ).toEqual(['rgb(149, 123, 255)', '600']);
            await expect(grid).toHaveClass(/grid-list--rows/);
            const first = cards.first();
            const second = cards.nth(1);
            await expect(first).toHaveClass(/grid-card--row/);

            // One column, 56px rows 8px apart, the 34 × 46 cover.
            const firstBox = await box(first);
            const secondBox = await box(second);
            const gridBox = await box(grid.locator('.grid-list__grid'));
            expect(Math.round(firstBox.height)).toBe(56);
            expect(
                Math.abs(firstBox.width - gridBox.width)
            ).toBeLessThanOrEqual(1);
            expect(
                Math.round(secondBox.y - (firstBox.y + firstBox.height))
            ).toBe(8);
            const thumb = await box(first.locator('.grid-row-thumb'));
            expect([Math.round(thumb.width), Math.round(thumb.height)]).toEqual(
                [34, 46]
            );
            // The name, on one line, as the provider wrote it, in the old
            // page's 14px.
            const name = first.locator('.grid-row-name');
            await expect(name).toHaveText(
                (await first.getAttribute('title')) ?? ''
            );
            expect(
                await name.evaluate((element) => {
                    const style = getComputedStyle(element);
                    return [style.whiteSpace, style.fontSize];
                })
            ).toEqual(['nowrap', '14px']);

            // The row's star: on hover, and a click stars without opening.
            await first.hover();
            const star = first.locator(
                '.grid-row-end [data-test-id="grid-card-fav"]'
            );
            await expect
                .poll(() =>
                    star.evaluate(
                        (element) => getComputedStyle(element).opacity
                    )
                )
                .toBe('1');
            const listUrl = page.url();
            await star.click();
            await expect(star).toHaveAttribute('aria-pressed', 'true');
            expect(page.url()).toBe(listUrl);

            // Series keeps its grid; Films finds its rows again.
            await page.getByTestId('bar-tab-series').click();
            await expect(page).toHaveURL(/\/series/);
            await expect(cards.first()).toBeVisible({ timeout: 30_000 });
            await expect(cards.first()).not.toHaveClass(/grid-card--row/);
            await expect(pillGrid).toHaveAttribute('aria-pressed', 'true');

            await page.getByTestId('bar-tab-movies').click();
            await expect(page).toHaveURL(/\/vod/);
            await expect(cards.first()).toHaveClass(/grid-card--row/, {
                timeout: 30_000,
            });

            // A row opens its film, as a card does.
            await cards.nth(1).locator('.grid-row-name').click();
            await expect(page).not.toHaveURL(listUrl, { timeout: 20_000 });
        } finally {
            await closeElectronApp(app);
        }
    });
});
