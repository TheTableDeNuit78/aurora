import type { Page } from '@playwright/test';
import {
    addXtreamPortal,
    clickCategoryByNameExact,
    closeElectronApp,
    expect,
    launchElectronApp,
    leaveSettings,
    openSettings,
    openSettingsSection,
    openWorkspaceSection,
    resetMockServers,
    saveSettings,
    setSwitch,
    test,
    waitForXtreamWorkspaceReady,
    xtreamMockServer,
} from './electron-test-fixtures';
import { fetchXtreamVodFixture, getXtreamTitle } from './portal-mock-fixtures';

/**
 * C204 c (Hugo, 29 Nov 2026 at 18:36: « la fiche du fournisseur d'abord, puis
 * son affiche, sinon rien »): two same-titled, same-year films no poster of
 * the provider parts are parted by the provider's own sheet — its `tmdb_id`,
 * read by the main process with the account —: the card wears the name of the
 * one the sheet names, never the other's. The whole way: the window's pass,
 * the main, the worker's row, the provider's `get_vod_info`. TMDB is answered
 * here by a fictional route, with a fictional key: nothing leaves the machine.
 */
const SHEET_NAME = 'Le Jumeau de la Fiche';
const OTHER_NAME = 'Le Jumeau Synthétique';

/** Case, accents and punctuation aside, as the matcher compares names. */
function fold(text: string): string {
    return text
        .normalize('NFD')
        .replace(/[̀-ͯ]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, ' ')
        .trim();
}

function gridTitles(page: Page) {
    return page.locator('.category-content-layout mat-card .title');
}

test('@electron @tmdb C204 c: namesakes the provider’s sheet parts — the card wears the one it names', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(180_000);
    await resetMockServers(request, ['xtream']);
    const fixture = await fetchXtreamVodFixture(request);
    const film = fixture.items[1];
    const title = getXtreamTitle(film);
    // The provider's sheet of that film, as the main will read it.
    const answer = await request.get(
        `${xtreamMockServer}/player_api.php?action=get_vod_info&username=minimal&password=minimal&vod_id=${film.stream_id}`
    );
    const sheet = (await answer.json()) as {
        info?: { tmdb_id?: number | string };
    };
    const sheetId = Number(sheet.info?.tmdb_id);
    expect(Number.isInteger(sheetId) && sheetId > 0).toBe(true);
    const otherId = sheetId + 1;

    const app = await launchElectronApp(dataDir, {
        env: { AURORA_TMDB_CARD_TITLES_START_MS: '0' },
    });
    try {
        const page = app.mainWindow;
        await page.route('https://api.themoviedb.org/**', (route) => {
            const url = new URL(route.request().url());
            const query = url.searchParams.get('query') ?? '';
            const isFilm =
                url.pathname.endsWith('/search/movie') &&
                fold(query) === fold(title);
            if (url.pathname.includes('/search/')) {
                // The other namesake first: its rank alone would name it.
                return route.fulfill({
                    json: {
                        results: isFilm
                            ? [otherId, sheetId].map((id) => ({
                                  id,
                                  title:
                                      id === sheetId ? SHEET_NAME : OTHER_NAME,
                                  original_title: query,
                                  release_date: '2021-05-06',
                                  poster_path: `/twin-${id}.jpg`,
                              }))
                            : [],
                    },
                });
            }
            return route.fulfill({
                json: { id: sheetId, credits: { cast: [], crew: [] } },
            });
        });

        await addXtreamPortal(page, {
            username: 'minimal',
            password: 'minimal',
        });
        await waitForXtreamWorkspaceReady(page);

        // TMDB and French: the pass comes at once (START_MS 0).
        await openSettings(page);
        await page.getByTestId('select-language').click();
        await page.getByTestId('fr').click();
        await openSettingsSection(page, 'tmdb');
        await setSwitch(
            page.getByTestId('tmdb-enabled').getByRole('switch'),
            true
        );
        await page.getByTestId('tmdb-api-key').fill('fictional-e2e-key');
        await saveSettings(page);
        await leaveSettings(page);
        await expect(page).toHaveURL(/\/workspace\/xtreams\//);

        await openWorkspaceSection(page, 'Films');
        await clickCategoryByNameExact(page, fixture.categoryName);
        await expect(
            gridTitles(page).filter({ hasText: SHEET_NAME })
        ).toHaveCount(1, { timeout: 30_000 });
        await expect(
            gridTitles(page).filter({ hasText: OTHER_NAME })
        ).toHaveCount(0);
    } finally {
        await closeElectronApp(app);
    }
});
