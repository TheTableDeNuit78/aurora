import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

/** Holds a `route` handler of `page` between its fetch and its answer until
 *  the page closes; returns whether it is held yet. */
async function holdARouteUntilTheEnd(page: Page): Promise<() => boolean> {
    await page.goto('/');
    const app = new URL('/', page.url()).toString();
    let held = false;
    await page.route('**/held-until-the-end', async (route) => {
        const response = await route.fetch({ url: app });
        held = true;
        await page.waitForEvent('close', { timeout: 0 }).catch(() => undefined);
        await route.fulfill({ response, body: await response.text() });
    });
    await page.evaluate(() => {
        void fetch('/held-until-the-end').catch(() => undefined);
    });
    return () => held;
}

// 3R-E2E-SERVER-SETTINGS-INSTABLE-F4: a test that ends while one of its
// `route` handlers is between `route.fetch()` and `response.text()` failed on
// « Response has been disposed », its own steps all passed
// (`releaseRoutesOnClose`, `fixtures.ts`).
test('a route handler still in flight when its test ends does not fail it', async ({
    page,
}) => {
    await expect.poll(await holdARouteUntilTheEnd(page)).toBe(true);
});

// 3R-E2E-AURORA-CATEGORIES-AUTRE-LANGUE-INSTABLE-F1: the same race in a
// context the test opens and closes itself.
test('a context its test opened closes over a held route handler', async ({
    browser,
}) => {
    const context = await browser.newContext();
    const page = await context.newPage();
    await expect.poll(await holdARouteUntilTheEnd(page)).toBe(true);
    await context.close();
});
