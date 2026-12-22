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

// ---------------------------------------------------------------------------
// The old Aurora's two rows on the home page (Hugo's choice C48 A, 17 Nov
// 2026 at 19:46): « Nouveautés », the newest films, then « Nouvelles
// séries », each with « Tout voir › » to the account's Films or Séries.
// ---------------------------------------------------------------------------

/**
 * C77 A (Hugo, 19 Nov 2026 at 14:29): a title hidden from Films leaves the
 * Home page too — « Nouveautés » and the showcase — as the old Aurora's Home
 * left it out (HomePage.tsx:260-303); shown again, it is back at once.
 */
async function leavesOutAFilmHiddenFromFilms(page: Page): Promise<void> {
    const rail = page.getByTestId('dashboard-xtream-recently-added-rail');
    const railTitles = () =>
        page
            .getByTestId('dashboard-xtream-recently-added-rail-card')
            .evaluateAll((cards) =>
                cards.map((card) => card.getAttribute('title') ?? '')
            );
    // The showcase names each slide on its dot (« Show <title> »).
    const showcaseLabels = () =>
        page
            .getByTestId('dashboard-hero-dot')
            .evaluateAll((dots) =>
                dots.map((dot) => dot.getAttribute('aria-label') ?? '')
            );
    const cards = page.locator(
        'app-grid-list.category-content-grid--showcase mat-card'
    );
    const chip = page.getByTestId('catalog-hidden-titles');

    await goToDashboard(page);
    await expect(rail).toBeVisible({ timeout: 20_000 });
    const before = await railTitles();

    // A film both on Films and in « Nouveautés ».
    await page.getByTestId('bar-tab-movies').click();
    await expect(cards.first()).toBeVisible({ timeout: 30_000 });
    const films = await cards.evaluateAll((all) =>
        all.map((card) => card.getAttribute('title') ?? '')
    );
    const name = films.find((title) => before.includes(title)) ?? '';
    expect(name, `${films} / ${before}`).not.toBe('');

    await cards.filter({ hasText: name }).first().click({
        button: 'right',
    });
    await page.getByTestId('catalog-card-hide').click();
    await expect(chip).toContainText('1 hidden title(s)');

    await goToDashboard(page);
    await expect(rail).toBeVisible({ timeout: 20_000 });
    await expect.poll(railTitles).not.toContain(name);
    // The others stay, in their order (a capped row may take one more).
    const kept = before.filter((title) => title !== name);
    // read once: the poll above waited for the row without the film.
    expect((await railTitles()).slice(0, kept.length)).toEqual(kept);
    const featured = await showcaseLabels();
    expect(
        featured.some((label) => label.includes(name)),
        featured.join(' | ')
    ).toBe(false);
    await page.screenshot({
        path: test.info().outputPath('accueil-titre-masque.png'),
    });

    // Shown again from Films' chip: back on Home, no reload.
    await page.getByTestId('bar-tab-movies').click();
    await chip.click();
    await expect(chip).toHaveCount(0);
    await goToDashboard(page);
    await expect(rail).toBeVisible({ timeout: 20_000 });
    await expect.poll(railTitles).toEqual(before);
}

test.describe('Aurora home: the new films and the new series', () => {
    test('shows them in two rows, each opening its own page, leaves out a film hidden from Films, and brings it back once shown again', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(300_000);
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

            await page.setViewportSize({ width: 1600, height: 900 });
            await leavesOutAFilmHiddenFromFilms(page);
        } finally {
            await closeElectronApp(app);
        }
    });
});
