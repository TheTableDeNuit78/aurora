import type { Page } from '@playwright/test';
import { pictureForCase } from './case-picture.helpers';
import { expect, test } from './fixtures';
import { configureMockProviderBackend } from './provider-target-route';
import { createPwaMockIdentity } from './pwa-mock-state';
import {
    addXtreamPortal,
    interceptXtreamRequests,
} from './xtream-series-playback.fixture';

// ---------------------------------------------------------------------------
// C170 a (Hugo, 28 Nov 2026 at 21:35 and 21:44): « Affiner » left, with its
// minimum rating, its « Hide watched movies » and its chips; the toolbar keeps
// the sort list Affiner held, whole, in English and French. Where the app has
// no showcase to offer — the web app — the page is the same one, headed by its
// title (Hugo, 30 Dec 2026 at 14:54, #3306): its toolbar holds in every width.
//
// Before: `catalog-sort-chips.e2e.ts` (the chips and the refine menu), moved
// from `apps/electron-backend-e2e/src/catalog-sort-menus.e2e.ts` (T7b).
// ---------------------------------------------------------------------------

test.use({ serviceWorkers: 'block' });

// Aurora ships English and French only (Hugo, 16 nov. 2026).
const locales = ['en', 'fr'] as const;
type Locale = (typeof locales)[number];
// The first sort's name in each language (`WORKSPACE.SORT_SELECT.NEWEST`).
const newestSortName: Record<Locale, string> = {
    en: 'Recently added',
    fr: 'Ajouts récents',
};

async function switchLanguage(page: Page, locale: Locale): Promise<void> {
    const catalogUrl = page.url();
    // The settings open on their summary; General is its first card.
    await page.locator('a[href$="/workspace/settings"]').click();
    await page.waitForURL(/\/workspace\/settings\/overview$/);
    await page.locator('[data-test-id="settings-section-general"]').click();
    await page.waitForURL(/\/workspace\/settings\/general$/);
    await page.locator('[data-test-id="select-language"]').click();
    await page.locator(`mat-option[data-test-id="${locale}"]`).click();
    const save = page.locator('[data-test-id="save-settings"]');
    await save.click();
    await expect(save).toBeHidden();
    // A section goes back to the summary first (Hugo, 29 Dec 2026, #3217).
    await page.goBack();
    await page.waitForURL(/\/workspace\/settings\/overview$/);
    await page.goBack();
    await page.waitForURL(catalogUrl);
    await expect(
        page.locator('app-category-content-view mat-card').first()
    ).toBeVisible({ timeout: 20_000 });
}

/** Where the toolbar's parts sit, read in one frame. */
function toolbarLayout(page: Page) {
    return page
        .locator('app-category-content-view .category-content-header')
        .evaluate((toolbar) => {
            const found = <T extends Element>(selector: string): T => {
                const part = toolbar.querySelector<T>(selector);
                if (!part) throw new Error(`${selector} is missing`);
                return part;
            };
            const sort = found<HTMLSelectElement>(
                '[data-test-id="catalog-sort-select"]'
            );
            const box = toolbar.getBoundingClientRect();
            const list = sort.getBoundingClientRect();
            const count = found('.category-meta').getBoundingClientRect();
            return {
                overflow: toolbar.scrollWidth - toolbar.clientWidth,
                listWidth: list.width,
                listInside: list.left >= box.left && list.right <= box.right,
                countFromRight: box.right - count.right,
                sortValues: Array.from(sort.options, (option) => option.value),
                sortTexts: Array.from(sort.options, (option) =>
                    option.textContent?.trim()
                ),
            };
        });
}

test('@web @xtream keeps the sort list Affiner held, whole in the toolbar of the page without a showcase, in en and fr', async ({
    page,
}, testInfo) => {
    test.setTimeout(120_000);
    // Its own account (user1's catalog): resetting the shared user1 here
    // regenerated it under parallel tests that had read it (26 Nov 2026).
    const { username, password } = createPwaMockIdentity(
        testInfo.parallelIndex
    );
    await configureMockProviderBackend(page);
    await interceptXtreamRequests(page);
    await page.goto('/');
    await addXtreamPortal(page, { username, password });
    await page.setViewportSize({ width: 1280, height: 800 });
    // The same Series the desktop test read.
    await page.goto(page.url().replace(/\/vod.*$/, '/series'));
    await expect(
        page.locator('app-category-content-view mat-card').first()
    ).toBeVisible({ timeout: 20_000 });

    await pictureForCase(page, 'ANCIENNE-PAGE-F8-NAVIGATEUR');
    // The page's own title heads it: no showcase in a browser, and no
    // featured title in its place any more.
    await expect(
        page.locator('.workspace-content-frame h1.catalog-page-title')
    ).toHaveText('Series');
    await expect(
        page.locator('lib-catalog-hero, app-catalog-featured')
    ).toHaveCount(0);

    // No Refine, no chip, no rating: the list says the sort.
    for (const gone of [
        '.refine-action',
        '.active-refinements',
        '.refinement-chip',
    ]) {
        await expect(page.locator(gone)).toHaveCount(0);
    }
    // Series has no watch status (Films only). The web config reads
    // `data-testid`: the app's ids are `data-test-id`.
    await expect(
        page.locator('[data-test-id="catalog-watch-select"]')
    ).toHaveCount(0);
    await expect(
        page.locator('[data-test-id="catalog-sort-select"]')
    ).toBeVisible();

    const texts: Record<string, (string | undefined)[]> = {};
    for (const locale of locales) {
        if (locale !== 'en') await switchLanguage(page, locale);
        // The language's file may still be on its way when the catalog is
        // back (red under load in the common e2e, 29 Nov 2026 at 06:36: the
        // French list still read in English). Read the header once the
        // list speaks it: its names and its widths are that language's.
        await expect(
            page.locator('[data-test-id="catalog-sort-select"] option').first()
        ).toHaveText(newestSortName[locale], { timeout: 20_000 });
        const layout = await toolbarLayout(page);
        expect(layout.sortValues).toEqual([
            'date-desc',
            'date-asc',
            'name-asc',
            'name-desc',
            'rating-desc',
            'rating-asc',
        ]);
        // Every sort named, none left as a key.
        for (const text of layout.sortTexts) {
            expect(text, `${locale}: a sort's name`).toBeTruthy();
            expect(text).not.toMatch(/^WORKSPACE\./);
        }
        texts[locale] = layout.sortTexts;
        expect(
            layout.overflow,
            `${locale}: the toolbar fits`
        ).toBeLessThanOrEqual(1);
        expect(
            Math.abs(layout.countFromRight),
            `${locale}: the count closes the row, at its right`
        ).toBeLessThanOrEqual(1);
    }
    // The French names are French.
    expect(texts['fr']).not.toEqual(texts['en']);

    for (const width of [1280, 1024, 640, 360]) {
        await page.setViewportSize({ width, height: 800 });
        const layout = await toolbarLayout(page);
        expect(
            layout.overflow,
            `${width}: the toolbar fits`
        ).toBeLessThanOrEqual(1);
        expect(layout.listWidth, `${width}: the list shows`).toBeGreaterThan(0);
        expect(layout.listInside, `${width}: the list is whole`).toBe(true);
    }
});
