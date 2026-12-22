import { expect, test } from './fixtures';

// 3R-E2E-SERVER-SETTINGS-INSTABLE-F4: a test that ends while one of its
// `route` handlers is between `route.fetch()` and `response.text()` failed on
// « Response has been disposed », its own steps all passed (`fixtures.ts`,
// `releaseRoutesInFlight`). The race made certain: the handler is held until
// the page closes, so this test always ends with it in flight.
test('a route handler still in flight when its test ends does not fail it', async ({
    page,
}) => {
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
    await expect.poll(() => held).toBe(true);
});
