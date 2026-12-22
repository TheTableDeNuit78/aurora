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

// ---------------------------------------------------------------------------
// The old Aurora's two rows on the home page (Hugo's choice C48 A, 17 Nov
// 2026 at 19:46): « Nouveautés », the newest films, then « Nouvelles
// séries », each with « Tout voir › » to the account's Films or Séries.
// ---------------------------------------------------------------------------

test.describe('Aurora home: the new films and the new series', () => {
    test('shows them in two rows, each opening its own page', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(180_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        try {
            // `nouveautes` dates its series in epoch seconds, as real panels
            // do; the default mock's YYYY-MM-DD series never count as added.
            await addXtreamPortal(page, {
                username: 'nouveautes',
                password: 'nouveautes',
            });
            await waitForXtreamWorkspaceReady(page);
            await goToDashboard(page);

            const movies = page.getByTestId(
                'dashboard-xtream-recently-added-rail'
            );
            const series = page.getByTestId(
                'dashboard-xtream-recent-series-rail'
            );
            await expect(movies).toBeVisible({ timeout: 20_000 });
            await expect(series).toBeVisible();
            // The suite runs in English (e2e-english-ui.preload.cjs).
            await expect(movies.locator('.rail__label')).toHaveText(
                'New Movies'
            );
            await expect(series.locator('.rail__label')).toHaveText(
                'New Series'
            );

            // Films first, then series, as in the old Aurora.
            const moviesBox = await movies.boundingBox();
            const seriesBox = await series.boundingBox();
            expect(seriesBox?.y ?? 0).toBeGreaterThan(moviesBox?.y ?? 0);

            // Each row holds its own kind only: a film opens under /vod/,
            // a series under /series/.
            const hrefs = async (rail: typeof movies) =>
                rail
                    .locator('a.rail__card-link')
                    .evaluateAll((links) =>
                        links.map((link) => link.getAttribute('href') ?? '')
                    );
            const movieLinks = await hrefs(movies);
            const seriesLinks = await hrefs(series);
            expect(movieLinks.length).toBeGreaterThan(0);
            expect(seriesLinks.length).toBeGreaterThan(0);
            expect(movieLinks.every((href) => href.includes('/vod/'))).toBe(
                true
            );
            expect(seriesLinks.every((href) => href.includes('/series/'))).toBe(
                true
            );

            await series
                .getByTestId('dashboard-xtream-recent-series-rail-manage-all')
                .click();
            await expect(page).toHaveURL(
                /\/workspace\/xtreams\/[^/]+\/series$/
            );

            await goToDashboard(page);
            await expect(movies).toBeVisible({ timeout: 20_000 });
            await movies
                .getByTestId('dashboard-xtream-recently-added-rail-manage-all')
                .click();
            await expect(page).toHaveURL(/\/workspace\/xtreams\/[^/]+\/vod$/);
        } finally {
            await closeElectronApp(app);
        }
    });
});
