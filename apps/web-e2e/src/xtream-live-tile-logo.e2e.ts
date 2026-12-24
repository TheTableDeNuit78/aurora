import { pictureForCase } from './case-picture.helpers';
import { expect, test } from './fixtures';
import { configureMockProviderBackend } from './provider-target-route';
import { createPwaMockIdentity } from './pwa-mock-state';
import { playXtreamLiveChannel } from './xtream-live-channel.helpers';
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

const LOGOS = [
    '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200" viewBox="0 0 128 128"><circle cx="24" cy="84" r="20" fill="#0a84ff"/><text x="82" y="112" text-anchor="middle" font-family="Arial, sans-serif" font-weight="900" font-size="128" fill="#141414">3</text></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200" viewBox="0 0 128 128"><text x="64" y="77.68" text-anchor="middle" font-family="Arial, sans-serif" font-weight="900" font-size="38" fill="#050505">OUEST</text></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200" viewBox="0 0 128 128"><text x="64" y="97.12" text-anchor="middle" font-family="Arial, sans-serif" font-weight="900" font-size="92" fill="#4b2e83">K7</text></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200" viewBox="0 0 128 128"><rect x="0" y="40" width="64" height="48" fill="#1f49c8"/><rect x="64" y="40" width="64" height="48" fill="#8e1015"/><text x="64" y="79.84" text-anchor="middle" font-family="Arial, sans-serif" font-weight="900" font-size="44" fill="#ffffff">T1</text></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200" viewBox="0 0 128 128"><circle cx="24" cy="84" r="20" fill="#00d17f"/><text x="82" y="112" text-anchor="middle" font-family="Arial, sans-serif" font-weight="900" font-size="128" fill="#222222">5</text></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200" viewBox="0 0 128 128"><text x="64" y="92.8" text-anchor="middle" font-family="Arial, sans-serif" font-weight="900" font-size="80" fill="#ff7a1a">AB</text></svg>',
];
const logoOf = (url: string) =>
    LOGOS[[...url].reduce((sum, c) => sum + c.charCodeAt(0), 0) % LOGOS.length];

// 20 Nov 2026 (00:20): a logo that answers late left its tile an empty
// square for seconds, then the initials — IPTVnator's tile was empty too,
// until its error icon. The initials now show at once, under the logo,
// which covers them once it has painted.
// 5-CHAINES-LETTRES-AVANT-LOGO-F8 (23 Dec 2026): the rows of the list beside
// the player had the same empty square, for 21 s on a site that is gone.
test('@xtream a live tile, then its row, shows its initials until its logo has loaded', async ({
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
        await route.fulfill({
            contentType: 'image/svg+xml',
            body: PIXEL.length ? logoOf(route.request().url()) : '',
        });
    });
    await addXtreamPortal(page, { username, password });
    const live = page.url().replace(/\/vod.*$/, '/live');
    await page.goto(live);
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

    const row = await playXtreamLiveChannel(page);
    const rowLogo = row.locator('.channel-logo');
    const rowInitials = row.locator('[data-test-id="channel-logo-waiting"]');
    await expect(rowLogo).toHaveCount(1);
    // Soft: the picture is taken even without them, to compare.
    await expect.soft(rowInitials).toBeVisible();
    await expect(rowLogo).not.toHaveClass(/is-loaded/);
    await page.screenshot({
        path: testInfo.outputPath('liste-logo-attente.png'),
    });

    release();
    await expect(rowLogo).toHaveClass(/is-loaded/);
    await expect(rowInitials).toBeHidden();

    await page.goto(live);
    await page.locator('.context-panel .category-item').first().click();
    await expect(image).toHaveClass(/is-loaded/);
    await expect(initials).toBeHidden();
    await page.screenshot({ path: testInfo.outputPath('logo-loaded.png') });
    await page.mouse.move(1, 1);
    await page.waitForTimeout(800);
    await pictureForCase(page, 'DEFAUT-LOGOS-SOMBRES-CASE-NOIRE');
    await page.evaluate(() =>
        localStorage.setItem('aurora-catalog-view-live', 'list')
    );
    await page.goto(live);
    await page.locator('.context-panel .category-item').first().click();
    const listLogo = page.locator('.channel-row-logo img').first();
    await expect(listLogo).toBeVisible();
    await page.mouse.move(1, 1);
    await page.waitForTimeout(800);
    await pictureForCase(page, 'DEFAUT-LOGOS-SOMBRES-CASE-NOIRE-liste');
    await expect(listLogo).toHaveCSS('filter', /drop-shadow/);
});
