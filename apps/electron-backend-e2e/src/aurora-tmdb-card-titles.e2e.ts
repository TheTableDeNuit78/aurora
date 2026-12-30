import type { Page } from '@playwright/test';
import {
    addXtreamPortal,
    clickCategoryByNameExact,
    closeElectronApp,
    expect,
    fillWorkspaceSearch,
    launchElectronApp,
    leaveSettings,
    openSettings,
    openSettingsSection,
    openWorkspaceSection,
    resetMockServers,
    restartElectronApp,
    saveSettings,
    setSwitch,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import { fetchXtreamVodFixture, getXtreamTitle } from './portal-mock-fixtures';

/**
 * C144 a (Hugo, 25 Nov 2026 at 16:01: « tout les trucs dans RÉCEMMENT
 * AJOUTER [FR] vont avec les titres francais » ; 16:22: « C144A »): a film
 * TMDB names in French wears that name on its card and its sheet, and the
 * account's search finds it by that name; « Vider le cache TMDB » takes the
 * names back. TMDB is answered here by a fictional route, with a fictional
 * key: nothing leaves the machine.
 */
const FRENCH_NAME = 'La Traversée Synthétique';
const TMDB_ID = 4242;
/** S2-17: the French name of two same-titled namesakes, never worn. */
const TWIN_NAME = 'Le Jumeau Synthétique';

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

/** From Settings back to the account, as Hugo would: the browser's Back. */
async function backToAccount(page: Page): Promise<void> {
    await leaveSettings(page);
    await expect(page).toHaveURL(/\/workspace\/xtreams\//);
}

test('@electron @tmdb C144 a: a film TMDB names in French wears it on its card, its sheet and in the search', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(180_000);
    await resetMockServers(request, ['xtream']);
    const fixture = await fetchXtreamVodFixture(request);
    const title = getXtreamTitle(fixture.items[0]);
    const other = getXtreamTitle(fixture.items[1]);
    expect(fold(title)).not.toBe(fold(other));

    let app = await launchElectronApp(dataDir, {
        env: { AURORA_TMDB_CARD_TITLES_START_MS: '0' },
    });
    const asked: { query: string; language: string | null }[] = [];
    const answerTmdb = (page: Page) =>
        page.route('https://api.themoviedb.org/**', (route) => {
            const url = new URL(route.request().url());
            if (url.pathname.includes('/search/')) {
                const query = url.searchParams.get('query') ?? '';
                asked.push({
                    query,
                    language: url.searchParams.get('language'),
                });
                const isMovie = url.pathname.endsWith('/search/movie');
                const isFilm = isMovie && fold(query) === fold(title);
                // S2-17: two namesakes of the other film, and the provider
                // poses no TMDB poster to part them: no name is taken.
                const isTwin = isMovie && fold(query) === fold(other);
                return route.fulfill({
                    json: {
                        results: isFilm
                            ? [
                                  {
                                      id: TMDB_ID,
                                      title: FRENCH_NAME,
                                      original_title: query,
                                      release_date: '2021-03-04',
                                  },
                              ]
                            : isTwin
                              ? [4343, 4344].map((id) => ({
                                    id,
                                    title: TWIN_NAME,
                                    original_title: query,
                                    release_date: '2021-05-06',
                                    poster_path: `/twin-${id}.jpg`,
                                }))
                              : [],
                    },
                });
            }
            return route.fulfill({
                json: {
                    id: TMDB_ID,
                    title: FRENCH_NAME,
                    original_title: title,
                    release_date: '2021-03-04',
                    overview: 'Résumé synthétique de la fiche.',
                    credits: { cast: [], crew: [] },
                },
            });
        });
    try {
        let page = app.mainWindow;
        await answerTmdb(page);

        // The account first, in English: nothing is named yet.
        await addXtreamPortal(page, {
            username: 'minimal',
            password: 'minimal',
        });
        await waitForXtreamWorkspaceReady(page);

        // Then TMDB and French: the pass comes 2 s after, not an hour.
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
        await backToAccount(page);

        await openWorkspaceSection(page, 'Films');
        await clickCategoryByNameExact(page, fixture.categoryName);
        await expect(
            gridTitles(page).filter({ hasText: FRENCH_NAME })
        ).toHaveCount(1, { timeout: 30_000 });
        // The other films keep their provider's name — the one TMDB answers
        // with two namesakes too (S2-17: « rien » rather than a false name).
        await expect(
            gridTitles(page).filter({ hasText: other.split(':')[0] })
        ).not.toHaveCount(0);
        await expect(
            gridTitles(page).filter({ hasText: TWIN_NAME })
        ).toHaveCount(0);
        await expect(
            gridTitles(page).filter({ hasText: title.split(':')[0] })
        ).toHaveCount(0);
        // The pass asks in French; the app's other TMDB reads retry in English
        // when French finds nothing (tmdb-id-resolver.ts:75), as before.
        expect(
            asked.filter(
                (one) =>
                    fold(one.query) === fold(title) && one.language === 'fr-FR'
            )
        ).not.toHaveLength(0);
        const inFrench = new Set(
            asked
                .filter((one) => one.language === 'fr-FR')
                .map((one) => fold(one.query))
        );
        // Every film of the account, not only the category on screen.
        for (const item of fixture.items)
            expect(inFrench.has(fold(getXtreamTitle(item)))).toBe(true);

        // The sheet wears it too.
        await gridTitles(page).filter({ hasText: FRENCH_NAME }).click();
        await expect(page.locator('app-content-hero')).toContainText(
            FRENCH_NAME,
            { timeout: 20_000 }
        );
        await page.getByTestId('workspace-header-back').click();

        // The account's search finds it by its French name, accents aside.
        await fillWorkspaceSearch(page, 'traversee synthetique', {
            submit: true,
        });
        await expect(page).toHaveURL(/\/workspace\/xtreams\/[^/]+\/search/);
        const results = () =>
            page.locator('app-search-results .results-grid .content-card');
        await expect(results()).toHaveCount(1, { timeout: 20_000 });

        // Relaunched, the pass off: the names come from the profile — the
        // cards' at start, the search's at the worker's first request.
        app = await restartElectronApp(app, dataDir, {
            env: { AURORA_TMDB_CARD_TITLES_START_MS: '-1' },
        });
        page = app.mainWindow;
        await answerTmdb(page);
        // The app reopens on the account it left.
        await openWorkspaceSection(page, 'Films');
        await clickCategoryByNameExact(page, fixture.categoryName);
        await expect(
            gridTitles(page).filter({ hasText: FRENCH_NAME })
        ).toHaveCount(1, { timeout: 20_000 });
        await fillWorkspaceSearch(page, 'traversee synthetique', {
            submit: true,
        });
        await expect(page).toHaveURL(/\/workspace\/xtreams\/[^/]+\/search/);
        await expect(results()).toHaveCount(1, { timeout: 20_000 });

        // « Vider le cache TMDB »: the names go at once, and the search no
        // longer finds the French one.
        await openSettings(page);
        await openSettingsSection(page, 'tmdb');
        await page.getByTestId('tmdb-clear-cache').click();
        // 4-18: the question first.
        await page.getByTestId('confirm-dialog-confirm').click();
        await expect(page.getByTestId('tmdb-clear-cache')).toBeDisabled({
            timeout: 10_000,
        });
        await backToAccount(page);
        await openWorkspaceSection(page, 'Films');
        await clickCategoryByNameExact(page, fixture.categoryName);
        await expect(
            gridTitles(page).filter({ hasText: title.split(':')[0] })
        ).toHaveCount(1, { timeout: 20_000 });
        await expect(
            gridTitles(page).filter({ hasText: FRENCH_NAME })
        ).toHaveCount(0);
        await fillWorkspaceSearch(page, 'traversee synthetique', {
            submit: true,
        });
        await expect(page).toHaveURL(/\/workspace\/xtreams\/[^/]+\/search/);
        await expect(results()).toHaveCount(0, { timeout: 10_000 });
    } finally {
        await closeElectronApp(app);
    }
});
