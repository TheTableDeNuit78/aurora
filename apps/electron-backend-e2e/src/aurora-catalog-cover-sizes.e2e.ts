import type { Locator, Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    openSettings,
    openSettingsSection,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';

// ---------------------------------------------------------------------------
// C61 2 B (Hugo, 18 Nov 2026 at 12:55: « C61 1 B /2 B /3 A »): the old
// toolbar's four cover sizes (`films.md` § 1, § 2.2 point 6, § 5.4) — a pill
// 2px inside, 25px buttons each drawing a little cover (8 × 5 to 16 × 11),
// hidden in the list view. It sets IPTVnator's cover-size setting, the one
// Settings shows, with the old « très petites » (112px cards) added.
// ---------------------------------------------------------------------------

async function box(locator: Locator) {
    const found = await locator.boundingBox();
    expect(found).not.toBeNull();
    return found as NonNullable<typeof found>;
}

const railWidth = (page: Page) =>
    page.evaluate(() =>
        getComputedStyle(document.documentElement)
            .getPropertyValue('--cover-rail-width')
            .trim()
    );

test.describe('The cover sizes of Films and Series (C61 2 B)', () => {
    test('sizes the Films covers from the toolbar, Settings showing the same size', async ({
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
            const firstCard = grid.locator('mat-card').first();
            await expect(firstCard).toBeVisible({ timeout: 30_000 });

            // The pill: right after grid / list, 31px high, smallest first.
            const sizes = page.getByTestId('catalog-size-toggle');
            await expect(sizes).toHaveAttribute('aria-label', 'Cover size');
            const viewsBox = await box(page.getByTestId('catalog-view-toggle'));
            const sizesBox = await box(sizes);
            expect(sizesBox.x).toBeGreaterThan(viewsBox.x + viewsBox.width);
            expect(Math.round(sizesBox.height)).toBe(31);
            const buttons = sizes.locator('button');
            await expect(buttons).toHaveCount(4);
            const drawn: number[][] = [];
            for (let index = 0; index < 4; index += 1) {
                const cover = await box(
                    buttons.nth(index).locator('.catalog-toolbar__cover')
                );
                drawn.push([Math.round(cover.height), Math.round(cover.width)]);
                expect(Math.round((await box(buttons.nth(index))).height)).toBe(
                    25
                );
            }
            expect(drawn).toEqual([
                [8, 5],
                [11, 7],
                [13, 9],
                [16, 11],
            ]);
            // The e2e app speaks English: « Vignettes très petites » in French.
            const xsmall = page.getByTestId('catalog-size-xsmall');
            const medium = page.getByTestId('catalog-size-medium');
            await expect(xsmall).toHaveAttribute(
                'aria-label',
                'Extra-small covers'
            );
            await expect(medium).toHaveAttribute('aria-pressed', 'true');
            expect(await railWidth(page)).toBe('172px');
            const mediumWidth = (await box(firstCard)).width;
            expect(mediumWidth).toBeGreaterThanOrEqual(172);

            // « Très petites »: the old 112px cards, more of them a row.
            await xsmall.click();
            await expect(xsmall).toHaveAttribute('aria-pressed', 'true');
            await expect(medium).toHaveAttribute('aria-pressed', 'false');
            await expect
                .poll(() =>
                    page.evaluate(
                        () => document.documentElement.dataset['coverSize']
                    )
                )
                .toBe('xsmall');
            expect(await railWidth(page)).toBe('112px');
            await expect
                .poll(async () => (await box(firstCard)).width)
                .toBeLessThan(mediumWidth * 0.75);
            const smallWidth = (await box(firstCard)).width;
            expect(smallWidth).toBeGreaterThanOrEqual(112);
            expect(smallWidth).toBeLessThan(112 * 1.2);

            // Rows have no covers to size: the pill leaves, then comes back.
            await page.getByTestId('catalog-view-list').click();
            await expect(sizes).toHaveCount(0);
            await page.getByTestId('catalog-view-grid').click();
            await expect(sizes).toBeVisible();

            // Settings shows the size the toolbar chose.
            await openSettings(page);
            await openSettingsSection(page, 'appearance');
            await expect(page.getByTestId('cover-size-xsmall')).toHaveClass(
                /theme-switcher__option--selected/
            );
            await expect(page.getByTestId('cover-size-xsmall')).toContainText(
                'Extra small'
            );
        } finally {
            await closeElectronApp(app);
        }
    });
});
