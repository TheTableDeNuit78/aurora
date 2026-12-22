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
// C77 A (Hugo, 19 Nov 2026 at 14:29): a title hidden from Films leaves the
// Home page too — « Nouveautés » and the showcase — as the old Aurora's Home
// left it out (HomePage.tsx:260-303); shown again, it is back at once.
// ---------------------------------------------------------------------------

test.describe('Aurora home: the titles hidden from Films', () => {
    test('leaves a film hidden from Films out of the home page, and brings it back once shown again', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(240_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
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
        try {
            await page.setViewportSize({ width: 1600, height: 900 });
            // `nouveautes` fills both new rows (aurora-home-new-rows.e2e.ts).
            await addXtreamPortal(page, {
                username: 'nouveautes',
                password: 'nouveautes',
            });
            await waitForXtreamWorkspaceReady(page);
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
        } finally {
            await closeElectronApp(app);
        }
    });
});
