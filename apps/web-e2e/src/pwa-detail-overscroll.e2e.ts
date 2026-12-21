import { chromium } from '@playwright/test';
import { expect, test } from './fixtures';
import { configureMockProviderBackend } from './provider-target-route';
import {
    addXtreamPortal,
    interceptXtreamRequests,
} from './xtream-series-playback.fixture';

test('@xtream @pwa standalone series details stop vertical overscroll', async ({
    browserName,
    baseURL,
}) => {
    test.skip(browserName !== 'chromium', 'Requires Chromium app mode');
    // Its own Chromium in `--app` mode starts outside the shared browser
    // (14.4 s under the full web suite, trace of 25 Nov 2026), then the app
    // loads and a portal is added: the default 30 s did not cover it.
    test.setTimeout(90_000);
    const context = await chromium.launchPersistentContext('', {
        baseURL,
        channel: 'chromium',
        args: [`--app=${baseURL}`],
        serviceWorkers: 'block',
    });
    try {
        // `--app` loads the page before any init script exists, and that
        // first start remembers the default French (choice C33 A), which
        // `startInEnglish` then keeps: force English on every load.
        await context.addInitScript(() => {
            try {
                localStorage.setItem('iptvnator:preferred-language', 'en');
            } catch {
                // about:blank and other opaque origins have no storage.
            }
        });
        const [page] = context.pages();
        await configureMockProviderBackend(page);
        await interceptXtreamRequests(page);
        await page.goto('/');
        await expect
            .poll(() =>
                page.evaluate(
                    () => matchMedia('(display-mode: standalone)').matches
                )
            )
            .toBe(true);
        await addXtreamPortal(page);
        // Aurora's loading screen covers the app while the new portal's
        // catalog loads, fading in a few hundred ms after Movies opens: a
        // click on « Series » landing as it comes is swallowed (trace of
        // 26 Nov 2026 at 01:31: the click as /vod arrived, the screen 240 ms
        // later, the address still /vod 90 s on). Click once it has come and
        // gone, as the Electron tests' waitForXtreamImportToFinish does.
        const loading = page.locator(
            '[data-test-id="aurora-loading-screen"], .aurora-loading-placeholder, .workspace-loading-overlay'
        );
        await loading
            .first()
            .waitFor({ state: 'visible', timeout: 5_000 })
            .catch(() => undefined);
        await expect(loading).toHaveCount(0, { timeout: 30_000 });
        // This test proves a CSS rule, not a gesture: open « Series », then a
        // card, by dispatching their click on the element. In this headless
        // `--app` window Playwright's input does not always reach the
        // document once the new portal has loaded — the portal dialog still
        // takes its clicks, then no key or mouse event arrives for the rest of
        // the session, the top bar's tab as the card mid-page (`Enter → []`,
        // `click → []`, no card opened in 100 s, while a DOM click opened
        // /series: probes of 28 Nov 2026, 04:47-04:54 and 17:35-17:42; red 9
        // runs out of 9 from 17:19 to 17:38, on code that passed its 7 runs
        // from 04:56 to 08:56 and both probes after). RouterLink and the
        // card's (click) answer a dispatched click as they answer the mouse;
        // Electron's e2e click bar-tab-series with the real mouse.
        await page
            .getByRole('link', { name: 'Series', exact: true })
            .dispatchEvent('click');
        // The Movies grid stays on screen until the Series route has loaded,
        // and a movie card opens the same detail shell: wait for Series and a
        // visible card, then check the card opened a series.
        await page.waitForURL(/\/xtreams\/[^/]+\/series(?:[/?#]|$)/);
        const card = page.locator('app-grid-list mat-card').first();
        await expect(card).toBeVisible();
        await card.dispatchEvent('click');
        await page.waitForURL(/\/xtreams\/[^/]+\/series\/[^/]+\/[^/?#]+/);
        const shell = page.locator('app-portal-detail-shell');
        await expect(shell.getByRole('heading', { level: 1 })).toBeVisible();
        await expect(shell).toHaveCSS('overscroll-behavior-y', 'none');
    } finally {
        await context.close();
    }
});
