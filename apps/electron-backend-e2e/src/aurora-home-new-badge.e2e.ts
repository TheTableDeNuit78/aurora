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
// (l), 23 Nov 2026: « NOUVEAU » on the home rows (Hugo's choice C46, 17 Nov
// 2026: « juste écrit nouveau sur les nouveaux film et série »). The rows get
// the catalog's `added` as an ISO date (`mapDbRecentlyAddedToItem` through
// `normalizeStalkerDate`), which `isNewTitle` read as NaN: no mark ever
// showed there, while Films had it (seen by window 5 in Hugo's exe). And, as
// on Films (idée 22, C106 A), it leaves a title once its sheet is opened.
// The `nouveau` account dates its 6 films and 6 series these last hours.
// ---------------------------------------------------------------------------

const FILMS = 'dashboard-xtream-recently-added-rail';
const SERIES = 'dashboard-xtream-recent-series-rail';

test.describe('Aurora home: « NOUVEAU » on what the provider just added', () => {
    test('marks the new films and series of the home rows, and drops the mark of an opened sheet', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(180_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        const cards = (rail: string) =>
            page.getByTestId(rail).getByTestId(`${rail}-card`);
        // Each card's mark, in the row's order; null where there is none.
        const marks = (rail: string) =>
            cards(rail).evaluateAll((all) =>
                all.map(
                    (card) =>
                        card
                            .querySelector('[data-test-id="rail-card-new"]')
                            ?.textContent?.trim() ?? null
                )
            );
        const all = ['NEW', 'NEW', 'NEW', 'NEW', 'NEW', 'NEW'];
        try {
            await page.setViewportSize({ width: 1600, height: 900 });
            await addXtreamPortal(page, {
                username: 'nouveau',
                password: 'nouveau',
            });
            await waitForXtreamWorkspaceReady(page);
            await goToDashboard(page);

            // The suite runs in English (e2e-english-ui.preload.cjs).
            await expect(cards(FILMS)).toHaveCount(6, { timeout: 30_000 });
            await expect(cards(SERIES)).toHaveCount(6);
            await expect.poll(() => marks(FILMS)).toEqual(all);
            await expect.poll(() => marks(SERIES)).toEqual(all);
            // On the poster, where Films writes it.
            await expect(
                cards(FILMS)
                    .first()
                    .locator('.rail__art [data-test-id="rail-card-new"]')
            ).toBeVisible();
            await page.screenshot({
                path: test.info().outputPath('accueil-nouveau.png'),
            });

            // The second film's sheet opened from the row: its mark goes,
            // the others keep theirs, the series all keep theirs.
            await cards(FILMS).nth(1).getByTestId(`${FILMS}-card-link`).click();
            await expect(page).toHaveURL(/\/vod\/[^/?#]+\/\d+(?:[?#]|$)/);
            await goToDashboard(page);
            await expect(cards(FILMS)).toHaveCount(6, { timeout: 30_000 });
            await expect
                .poll(() => marks(FILMS))
                .toEqual(['NEW', null, 'NEW', 'NEW', 'NEW', 'NEW']);
            await expect.poll(() => marks(SERIES)).toEqual(all);
        } finally {
            await closeElectronApp(app);
        }
    });
});
