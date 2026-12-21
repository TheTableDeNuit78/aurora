import type { Page } from '@playwright/test';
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
import { routeDeterministicArtwork } from './performance/compositing-probe';

// 4-VITRINE-RETOUR-UNE-DIAPO-F4 and Hugo's choice C529 B (12 Dec 2026 at
// 13:35). The mock lists posters only and has no TMDB: the Home showcase
// shows posters. Opening a title's sheet gives that title a wide image; back
// on the Home screen, the showcase fell from its five slides to that title
// alone, without dots or rotation. The posters now stay until the wide
// images fill every place, and never a wide image among them (Hugo, 17 Nov
// 2026 at 22:12).

const dotCount = (page: Page) => page.getByTestId('dashboard-hero-dot').count();

/** The showcase's slides showing a wide image, not a poster. */
const wideSlides = (page: Page) =>
    page
        .getByTestId('dashboard-hero')
        .locator(
            '.hero__backdrop:not(.hero__backdrop--poster):not(.hero__backdrop--live) .hero__backdrop-image'
        )
        .count();

test.describe('Dashboard hero, back from a sheet', () => {
    test('keeps every poster when the title just opened gained a wide image', async ({
        dataDir,
        request,
    }, testInfo) => {
        test.setTimeout(180_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;

        try {
            await routeDeterministicArtwork(page);
            await addXtreamPortal(page);
            await waitForXtreamWorkspaceReady(page);
            await goToDashboard(page);
            await expect(page.getByTestId('dashboard-hero')).toBeVisible({
                timeout: 20_000,
            });
            await expect
                .poll(() => dotCount(page), { timeout: 30_000 })
                .toBeGreaterThanOrEqual(2);
            const places = await dotCount(page);
            expect(await wideSlides(page)).toBe(0);

            // The newest title, opened from its rail: its sheet shows the
            // wide image the title now has.
            await page
                .getByTestId('dashboard-xtream-recently-added-rail-card')
                .first()
                .getByRole('link')
                .first()
                .click();
            await expect(page).not.toHaveURL(/\/workspace\/dashboard$/);
            await expect(
                page.locator(
                    'app-content-hero .hero__backdrop:not(.hero__backdrop--blurred) .hero__backdrop-image'
                )
            ).toBeVisible({ timeout: 20_000 });

            await page.goBack();
            await page.waitForURL(/\/workspace\/dashboard$/);
            // Six readings over three seconds: the fall came within one.
            for (let reading = 0; reading < 6; reading++) {
                expect(await dotCount(page), `reading ${reading}`).toBe(places);
                expect(await wideSlides(page), `reading ${reading}`).toBe(0);
                await page.waitForTimeout(500);
            }
            await page.screenshot({ path: testInfo.outputPath('retour.png') });
        } finally {
            await closeElectronApp(app);
        }
    });
});
