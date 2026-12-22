import type { Page } from '@playwright/test';
import { closePlayingDetail } from './dashboard-e2e-flows';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import { startSlowXtreamPortal } from './support/slow-xtream-portal';

// ---------------------------------------------------------------------------
// C141 a (Hugo, 25 Nov 2026 at 15:52: « c141 a »): a sheet draws at once what
// the list knows — the title, the rating, the poster —, the rest grey, and
// the provider's detail then fills the same head, nothing entering twice.
// « Lire » pressed meanwhile reads « Ouverture… », greyed, and the film starts
// with the detail (the old sheet's, MovieDetailPage.tsx:103-109, 510-550). A
// sheet opened again in the session shows at once, from the kept answer.
// The provider is slowed down here: the local mock answers before anything
// could be seen.
// ---------------------------------------------------------------------------

// Long enough to press « Lire » before the detail lands; what is drawn
// sooner than that comes from the list (or, reopened, from the kept answer).
const DETAIL_DELAY_MS = 5_000;
const SOONER_MS = 3_000;

/** Marks the head, so a head that entered again is told apart. */
async function markHead(page: Page): Promise<void> {
    await page
        .locator('app-content-hero .hero__content')
        .evaluate((head) => head.setAttribute('data-e2e-head', 'first'));
}

async function openFirstCard(page: Page, tab: 'movies' | 'series') {
    await page.getByTestId(`bar-tab-${tab}`).click();
    await page
        .locator('app-workspace-context-panel .category-item:visible')
        .first()
        .click();
    const card = page.locator('.category-content-layout mat-card').first();
    await expect(card).toBeVisible({ timeout: 30_000 });
    const opened = Date.now();
    await card.click();
    return opened;
}

test.describe('Aurora: a sheet draws what the list knows at once (C141 a)', () => {
    test('a film: the head at once, « Lire » waits for the detail, then starts; reopened at once', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(240_000);
        await resetMockServers(request, ['xtream']);
        const portal = await startSlowXtreamPortal();
        try {
            const app = await launchElectronApp(dataDir);
            const page = app.mainWindow;
            try {
                await page.setViewportSize({ width: 1600, height: 900 });
                await addXtreamPortal(page, {
                    serverUrl: portal.origin,
                    username: 'marketing',
                    password: 'marketing',
                });
                await waitForXtreamWorkspaceReady(page);
                portal.setDelays({ get_vod_info: DETAIL_DELAY_MS });

                const opened = await openFirstCard(page, 'movies');
                const title = page.locator('.details__title');
                await expect(title).toContainText('Black Harbor', {
                    timeout: SOONER_MS,
                });
                const drawnAfter = Date.now() - opened;
                await expect(
                    page.locator('[data-test-id="hero-pending-description"]')
                ).toBeVisible();
                await expect(
                    page.locator('[data-test-id="hero-skeleton"]')
                ).toHaveCount(0);
                await markHead(page);

                const primary = page.locator(
                    '[data-testid="vod-primary-action"]'
                );
                await expect(primary).toBeEnabled();
                await primary.click();
                await expect(primary).toBeDisabled();
                await expect(primary).toContainText('Opening…');

                // The detail arrives and the film starts by itself — the
                // player folds the head away (watch state) — in the same
                // head, now filled.
                await expect(
                    page.locator('app-portal-inline-player app-web-player-view')
                ).toBeVisible({ timeout: DETAIL_DELAY_MS + 30_000 });
                await expect(
                    page.locator('app-content-hero .details__description')
                ).toBeAttached();
                await expect(
                    page.locator('[data-test-id="hero-pending-description"]')
                ).toHaveCount(0);
                await expect(
                    page.locator('app-content-hero .hero__content')
                ).toHaveAttribute('data-e2e-head', 'first');
                console.log(`[C141 a] film head drawn after ${drawnAfter} ms`);

                // Reopened in the session: the kept answer, at once. The
                // sheet's Back closes the player first (S2-3b), as a real
                // return does: left while it plays, the film would go on in
                // the PC's mini over the list (4b-1).
                await closePlayingDetail(page);
                await page.goBack();
                await expect(
                    page.locator('.category-content-layout mat-card').first()
                ).toBeVisible({ timeout: 30_000 });
                const reopened = Date.now();
                await page
                    .locator('.category-content-layout mat-card')
                    .first()
                    .click();
                await expect(
                    page.locator('app-content-hero .details__description')
                ).toBeVisible({ timeout: SOONER_MS });
                console.log(
                    `[C141 a] film reopened whole after ${Date.now() - reopened} ms`
                );
            } finally {
                await closeElectronApp(app);
            }
        } finally {
            await portal.close();
        }
    });

    test('a series: the head at once, the episodes grey, then the same head filled', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(240_000);
        await resetMockServers(request, ['xtream']);
        const portal = await startSlowXtreamPortal();
        try {
            const app = await launchElectronApp(dataDir);
            const page = app.mainWindow;
            try {
                await page.setViewportSize({ width: 1600, height: 900 });
                await addXtreamPortal(page, {
                    serverUrl: portal.origin,
                    username: 'marketing',
                    password: 'marketing',
                });
                await waitForXtreamWorkspaceReady(page);
                portal.setDelays({ get_series_info: DETAIL_DELAY_MS });

                await openFirstCard(page, 'series');
                await expect(page.locator('.details__title')).not.toBeEmpty({
                    timeout: SOONER_MS,
                });
                await expect(
                    page.locator('[data-test-id="hero-pending-description"]')
                ).toBeVisible();
                await expect(
                    page.locator('[data-test-id="episodes-skeleton-section"]')
                ).toBeVisible();
                await expect(
                    page.locator('[data-test-id="hero-skeleton"]')
                ).toHaveCount(0);
                await markHead(page);

                await expect(page.locator('app-season-container')).toBeVisible({
                    timeout: DETAIL_DELAY_MS + 15_000,
                });
                await expect(
                    page.locator('[data-test-id="episodes-skeleton-section"]')
                ).toHaveCount(0);
                await expect(
                    page.locator('app-content-hero .hero__content')
                ).toHaveAttribute('data-e2e-head', 'first');
            } finally {
                await closeElectronApp(app);
            }
        } finally {
            await portal.close();
        }
    });
});
