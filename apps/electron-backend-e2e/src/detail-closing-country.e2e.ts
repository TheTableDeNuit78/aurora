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
// D798 (Hugo, 21 Nov 2026 at 18:08: « vous terminez à 100% l'accueil, film,
// série et direct »). The old Aurora kept a country closing a title only when
// it told two titles of the account apart, and then wrote it out in the app's
// language (docs/FEATURES.md:51); a country that tells nothing apart left. The
// cards do so since 051279bed; this checks the sheets they open and the home
// page's « Nouveautés » (the « Recently added » page left with R3, Hugo,
// 29 Nov 2026 at 20:15 and 20:42). The `pays` portal closes its first films with
// « Love Island (US) (2019) », « Love Island (GB) (2019) » and « Wild Cards
// (CA) (2024) », its first series with « Shameless (US) », « Shameless » and
// « Ghosts (GB) ». The suite runs in English.
// ---------------------------------------------------------------------------

const heading = (page: Page) =>
    page.locator('app-content-hero .details__heading');

async function openCard(page: Page, tab: string, title: RegExp) {
    await page.getByTestId(tab).click();
    const card = page
        .locator('app-grid-list mat-card')
        .filter({ has: page.locator('.title', { hasText: title }) });
    await expect(card).toHaveCount(1, { timeout: 30_000 });
    await card.click();
    await expect(heading(page)).toBeVisible({ timeout: 20_000 });
}

async function expectSheetTitle(page: Page, shown: string, gone: RegExp) {
    await expect(heading(page)).toContainText(shown);
    await expect(heading(page)).not.toContainText(gone);
}

test('@electron @aurora a sheet keeps a closing country only when it tells two titles apart, written out', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(240_000);
    await resetMockServers(request, ['xtream']);
    const app = await launchElectronApp(dataDir);
    const page = app.mainWindow;
    try {
        await page.setViewportSize({ width: 1600, height: 900 });
        await addXtreamPortal(page, { username: 'pays', password: 'pays' });
        await waitForXtreamWorkspaceReady(page);

        // Films: the two « Love Island » are told apart by their country.
        await openCard(page, 'bar-tab-movies', /Love Island \(United States\)/);
        await expectSheetTitle(
            page,
            'Love Island (United States)',
            /\((US|GB)\)/
        );
        await page.goBack();
        await openCard(page, 'bar-tab-movies', /^\s*Wild Cards\b/);
        await expectSheetTitle(page, 'Wild Cards', /\((CA|Canada)\)/);

        // Series: « Shameless (US) » beside a plain « Shameless ».
        await openCard(page, 'bar-tab-series', /Shameless \(United States\)/);
        await expectSheetTitle(page, 'Shameless (United States)', /\(US\)/);
        await page.goBack();
        await openCard(page, 'bar-tab-series', /^\s*Ghosts\b/);
        await expectSheetTitle(page, 'Ghosts', /\((GB|United Kingdom)\)/);
        await page.screenshot({
            path: test.info().outputPath('fiche-pays.png'),
        });

        // The home page's « Nouveautés » writes its cards as Films does.
        await goToDashboard(page);
        const cards = page.getByTestId(
            'dashboard-xtream-recently-added-rail-card'
        );
        await expect(cards.first()).toBeVisible({ timeout: 20_000 });
        const written = async () =>
            (
                await cards.evaluateAll((all) =>
                    all.map((card) => card.getAttribute('title') ?? '')
                )
            ).map((title) => title.replace(/\s+/g, ' ').trim());
        await expect
            .poll(async () =>
                (await written())
                    .filter((title) => /Love Island/.test(title))
                    .sort()
            )
            .toEqual([
                expect.stringMatching(/^Love Island \(United Kingdom\)/),
                expect.stringMatching(/^Love Island \(United States\)/),
            ]);
        const titles = await written();
        const wildCards = titles.find((title) => /Wild Cards/.test(title));
        expect(wildCards, titles.join(' | ')).toMatch(/^Wild Cards\b/);
        expect(wildCards).not.toMatch(/\((CA|Canada)\)/);
        await page.screenshot({
            path: test.info().outputPath('nouveautes-pays.png'),
        });
    } finally {
        await closeElectronApp(app);
    }
});
