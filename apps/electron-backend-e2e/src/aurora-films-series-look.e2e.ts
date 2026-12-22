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
// S2-13 — what Films and Series still lacked of the old page
// (notes/ecrans-ancien/films.md, series.md, communs.md): the room kept under
// the showcase follows the cards' size, the page comes in once a visit, and
// a watched film's « ✓ VU » says what it is on hover.
// ---------------------------------------------------------------------------

async function frames(page: Page) {
    await page.evaluate(
        () =>
            new Promise<void>((done) =>
                requestAnimationFrame(() => requestAnimationFrame(() => done()))
            )
    );
}

async function heightOf(locator: Locator) {
    const found = await locator.boundingBox();
    expect(found).not.toBeNull();
    return Math.round((found as NonNullable<typeof found>).height);
}

/** The page shown, marked so a page built again is told apart. */
const pageView = (page: Page) => page.locator('app-category-content-view');

async function markPage(page: Page) {
    await expect(pageView(page)).toHaveCount(1, { timeout: 20_000 });
    await pageView(page).evaluate((element) => {
        (element as HTMLElement).dataset['lookProbe'] = 'kept';
    });
}

/** The same page kept, or a page built again that does not come in. */
async function expectStill(page: Page) {
    await expect(pageView(page)).toHaveCount(1, { timeout: 20_000 });
    const { kept, entering } = await pageView(page).evaluate((element) => ({
        kept: (element as HTMLElement).dataset['lookProbe'] === 'kept',
        entering: element.classList.contains('catalog-page-entrance'),
    }));
    expect(kept || !entering).toBe(true);
}

async function expectEntering(page: Page) {
    await expect(pageView(page)).toHaveCount(1, { timeout: 20_000 });
    await expect(pageView(page)).toHaveClass(/catalog-page-entrance/);
    // Angular scopes the keyframes to the component (`_ngcontent-…_`).
    expect(
        await pageView(page).evaluate(
            (element) => getComputedStyle(element).animationName
        )
    ).toMatch(/(?:^|_)catalog-page-fade-up$/);
}

test.describe('Films and Series, the old look (S2-13)', () => {
    test('comes in once a visit, keeps the room for the first row by the cards’ size, and « VU » names its right click', async ({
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

            // From another screen: Films comes in.
            await page.getByTestId('bar-tab-movies').click();
            await expect(page).toHaveURL(/\/vod/);
            await expectEntering(page);

            await test.step('the room for the first row follows the cards’ size', async () => {
                // Tall enough that no size meets the showcase's 360px floor.
                await page.setViewportSize({ width: 1600, height: 1100 });
                const catalogHero = page
                    .getByTestId('catalog-showcase-lead')
                    .getByTestId('catalog-hero');
                const hero = catalogHero.getByTestId('dashboard-hero');
                await expect(hero).toBeVisible({ timeout: 30_000 });

                const heights: Record<string, number> = {};
                for (const size of ['xsmall', 'small', 'medium', 'large']) {
                    await page.getByTestId(`catalog-size-${size}`).click();
                    await expect(catalogHero).toHaveAttribute(
                        'data-cover-size',
                        size
                    );
                    await frames(page);
                    heights[size] = await heightOf(hero);
                }
                // The old `--sousLaVitrine` (films.md:187-189): 418, 445, 511
                // and 622px under it; the showcase gives the difference back.
                expect(heights['xsmall'] - heights['medium']).toBe(511 - 418);
                expect(heights['small'] - heights['medium']).toBe(511 - 445);
                expect(heights['medium'] - heights['large']).toBe(622 - 511);

                // Back to the first size and window, for what follows.
                await page.getByTestId('catalog-size-medium').click();
                await expect(catalogHero).toHaveAttribute(
                    'data-cover-size',
                    'medium'
                );
                await page.setViewportSize({ width: 1600, height: 900 });
            });

            // A category of the same page: still.
            await markPage(page);
            await page
                .locator('app-workspace-context-panel .category-item:visible')
                .nth(1)
                .click();
            await expect(page).toHaveURL(/\/vod\/[^/?#]+/);
            await expectStill(page);

            // A film watched from its sheet, then back: still.
            const grid = page.locator('app-grid-list');
            const first = grid.locator('mat-card').first();
            await expect(first).toBeVisible({ timeout: 30_000 });
            await markPage(page);
            await first.click();
            const toggle = page.locator('[data-testid="vod-watched-toggle"]');
            await toggle.click();
            await expect(toggle).toHaveAttribute('aria-pressed', 'true', {
                timeout: 15_000,
            });
            await page.goBack();
            await expectStill(page);

            // « VU » says what it is, its right click with it (Xtream's card
            // menu takes the mark off), and a click on it opens the film.
            const seen = grid.getByTestId('grid-card-seen').first();
            await expect(seen).toBeVisible({ timeout: 30_000 });
            await seen.hover();
            await expect(page.locator('.mat-mdc-tooltip').last()).toHaveText(
                /^(You've watched this film \(right-click to remove the mark\)|Tu as vu ce film \(clic droit pour retirer la marque\))$/,
                { timeout: 10_000 }
            );
            await seen.click();
            await expect(toggle).toBeVisible({ timeout: 15_000 });
            await page.goBack();

            // Series is another page: it comes in.
            await page.getByTestId('bar-tab-series').click();
            await expect(page).toHaveURL(/\/series/);
            await expectEntering(page);
        } finally {
            await closeElectronApp(app);
        }
    });
});
