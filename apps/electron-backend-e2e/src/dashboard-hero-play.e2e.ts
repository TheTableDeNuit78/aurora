import { Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    goToDashboard,
    launchElectronApp,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import {
    routePlayableStreams,
    startAndConfirmPlayback,
} from './playable-stream-fixture';

// The home showcase's « Lire » and star, as the old Aurora's (Hugo's choice
// C51 A, 17 Nov 2026): « Lire » opens the film's page and plays it there, the
// star adds the film to the favorites, and the showcase stays on it.
const PLAY_LABEL = /^(Play|Lire)$/;

const primary = (page: Page) =>
    page.getByTestId('dashboard-hero-primary-action');
const titleOnScreen = (page: Page) =>
    page.locator('.hero__content:not([inert]) .hero__title');

/** Shows the first slide offering « Lire » and returns its title. */
async function showFilmToPlay(page: Page): Promise<string> {
    const dots = page.getByTestId('dashboard-hero-dot');
    await expect.poll(() => dots.count()).toBeGreaterThanOrEqual(2);
    const count = await dots.count();
    for (let index = 0; index < count; index++) {
        await dots.nth(index).click();
        await expect(dots.nth(index)).toHaveAttribute('aria-current', 'true');
        const label =
            (await primary(page).locator('span').first().textContent()) ?? '';
        if (PLAY_LABEL.test(label.trim())) {
            return ((await titleOnScreen(page).textContent()) ?? '').trim();
        }
    }
    throw new Error('No showcase slide offers « Lire »');
}

test.describe('Dashboard hero play and star', () => {
    test('stars a film in place, then plays it from its page, once', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(150_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;

        try {
            await addXtreamPortal(page);
            await waitForXtreamWorkspaceReady(page);
            await goToDashboard(page);
            await expect(page.getByTestId('dashboard-hero')).toBeVisible();

            const title = await showFilmToPlay(page);
            expect(title.length).toBeGreaterThan(0);

            // The star: filled, the same film still on screen; then emptied.
            const star = page.getByTestId('dashboard-hero-favorite');
            await expect(star).toHaveAttribute('aria-pressed', 'false');
            await star.click();
            await expect(star).toHaveAttribute('aria-pressed', 'true');
            await expect(titleOnScreen(page)).toHaveText(title);
            // It neither opens nor plays anything (Hugo, 18 Nov 2026 at
            // 02:13: « quand je fais favoris il ne demarre pas tout seul et
            // heuresement »).
            await page.waitForTimeout(1000);
            await expect(page).toHaveURL(/\/workspace\/dashboard$/);
            await expect(page.locator('app-web-player-view')).toHaveCount(0);
            await star.click();
            await expect(star).toHaveAttribute('aria-pressed', 'false');
            await expect(titleOnScreen(page)).toHaveText(title);

            // « Lire »: the film's page, and the film playing in it (its
            // inline player stands where the page's own buttons were).
            await routePlayableStreams(page);
            await startAndConfirmPlayback(page, () => primary(page).click(), 1);
            await expect(page).not.toHaveURL(/\/workspace\/dashboard$/);
            const filmUrl = page.url();
            await expect(
                page.locator('app-portal-inline-player app-web-player-view')
            ).toHaveCount(1);

            // Back then Forward opens the page again; it does not play.
            await page.goBack();
            await page.waitForURL(/\/workspace\/dashboard$/);
            await page.goForward();
            await page.waitForURL(filmUrl);
            await expect(
                page.locator('[data-testid="vod-primary-action"]')
            ).toBeVisible();
            await page.waitForTimeout(3_000);
            await expect(
                page.locator('app-portal-inline-player app-web-player-view')
            ).toHaveCount(0);
        } finally {
            await closeElectronApp(app);
        }
    });
});
