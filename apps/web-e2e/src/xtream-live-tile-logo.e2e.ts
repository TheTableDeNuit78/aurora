import { expect, test } from './fixtures';
import { configureMockProviderBackend } from './provider-target-route';
import { createPwaMockIdentity } from './pwa-mock-state';
import {
    addXtreamPortal,
    interceptXtreamRequests,
} from './xtream-series-playback.fixture';

test.use({ serviceWorkers: 'block' });

/** One transparent pixel: a logo that loads. */
const PIXEL = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
    'base64'
);

// 20 Nov 2026 (00:20): a logo that answers late left its tile an empty
// square for seconds, then the initials — IPTVnator's tile was empty too,
// until its error icon. The initials now show at once, under the logo,
// which covers them once it has painted.
test('@xtream a live tile shows its initials until its logo has loaded', async ({
    page,
}, testInfo) => {
    // Its own account (user1's catalog): resetting the shared user1 here
    // regenerated it under parallel tests that had read it (26 Nov 2026).
    const { username, password } = createPwaMockIdentity(
        testInfo.parallelIndex
    );
    await configureMockProviderBackend(page);
    await page.goto('/');
    await interceptXtreamRequests(page);
    let release: () => void = () => undefined;
    const answered = new Promise<void>((resolve) => {
        release = resolve;
    });
    await page.route('**/picsum.photos/**', async (route) => {
        await answered;
        await route.fulfill({ contentType: 'image/png', body: PIXEL });
    });
    await addXtreamPortal(page, { username, password });
    await page.goto(page.url().replace(/\/vod.*$/, '/live'));
    await page.locator('.context-panel .category-item').first().click();

    const logo = page
        .locator(
            '#live-channel-tiles mat-card.grid-card--tile .channel-tile-logo'
        )
        .first();
    const image = logo.locator('img');
    const initials = logo.locator(
        '[data-test-id="channel-tile-initials-waiting"]'
    );
    await expect(image).toHaveCount(1);
    await expect(initials).toBeVisible();
    // Drawn by CSS from data-initials, never written inside (axe
    // « label-content-name-mismatch », 20 Nov 2026): what shows is the
    // ::before's content.
    await expect(initials).toHaveAttribute('data-initials', /\S/);
    expect(
        await initials.evaluate(
            (element) => getComputedStyle(element, '::before').content
        )
    ).toMatch(/^"\S+"$/);
    await expect(image).not.toHaveClass(/is-loaded/);
    await page.screenshot({ path: testInfo.outputPath('logo-waiting.png') });

    release();
    await expect(image).toHaveClass(/is-loaded/);
    await expect(initials).toBeHidden();
    await page.screenshot({ path: testInfo.outputPath('logo-loaded.png') });
});
