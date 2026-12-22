import type { Page } from '@playwright/test';
import {
    addXtreamPortal,
    clickCategoryByNameExact,
    closeElectronApp,
    expect,
    launchElectronApp,
    openSettings,
    openSettingsSection,
    openWorkspaceSection,
    resetMockServers,
    saveSettings,
    setSwitch,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import { fetchXtreamVodFixture, getXtreamTitle } from './portal-mock-fixtures';

/**
 * C204 d (C312 b; Hugo, C260 1: « son choix gardé, la carte et la fiche
 * suivent »): « Corriger la correspondance TMDB » on a sheet is the title's
 * choice — the dialog says it holds for every copy, and the card follows at
 * once: the chosen film's French name, the provider's name for « Données du
 * fournisseur », TMDB's own find again for « Automatique ». TMDB is answered
 * by a fictional route, with a fictional key: nothing leaves the machine.
 */
const FOUND_NAME = 'La Traversée Synthétique';
const FOUND_ID = 4242;
const CHOSEN_NAME = 'Le Bon Choix Synthétique';
const CHOSEN_ID = 4747;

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

test('@electron @tmdb @tmdb-match C204 d: a sheet choice renames its card at once, and says it holds for every copy', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(180_000);
    await resetMockServers(request, ['xtream']);
    const fixture = await fetchXtreamVodFixture(request);
    const title = getXtreamTitle(fixture.items[0]);
    const providerName = title.split(':')[0];
    expect(fold(providerName)).not.toContain(fold(FOUND_NAME));

    const app = await launchElectronApp(dataDir, {
        env: { AURORA_TMDB_CARD_TITLES_START_MS: '0' },
    });
    try {
        const page = app.mainWindow;
        await page.route('https://api.themoviedb.org/**', (route) => {
            const url = new URL(route.request().url());
            if (url.pathname.includes('/search/')) {
                const query = fold(url.searchParams.get('query') ?? '');
                const isMovie = url.pathname.endsWith('/search/movie');
                return route.fulfill({
                    json: {
                        results: !isMovie
                            ? []
                            : query === fold(title)
                              ? [
                                    {
                                        id: FOUND_ID,
                                        title: FOUND_NAME,
                                        original_title: title,
                                        release_date: '2021-03-04',
                                    },
                                ]
                              : query.includes('bon choix')
                                ? [
                                      {
                                          id: CHOSEN_ID,
                                          title: CHOSEN_NAME,
                                          original_title: CHOSEN_NAME,
                                          release_date: '2019-01-02',
                                      },
                                  ]
                                : [],
                    },
                });
            }
            const chosen = url.pathname.endsWith(`/${CHOSEN_ID}`);
            return route.fulfill({
                json: {
                    id: chosen ? CHOSEN_ID : FOUND_ID,
                    title: chosen ? CHOSEN_NAME : FOUND_NAME,
                    original_title: chosen ? CHOSEN_NAME : title,
                    release_date: chosen ? '2019-01-02' : '2021-03-04',
                    overview: chosen
                        ? 'Résumé du film choisi.'
                        : 'Résumé du film trouvé.',
                    credits: { cast: [], crew: [] },
                },
            });
        });

        await addXtreamPortal(page, {
            username: 'minimal',
            password: 'minimal',
        });
        await waitForXtreamWorkspaceReady(page);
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
        await page.goBack();
        await expect(page).toHaveURL(/\/workspace\/xtreams\//);

        await openWorkspaceSection(page, 'Films');
        await clickCategoryByNameExact(page, fixture.categoryName);
        const card = (name: string) =>
            gridTitles(page).filter({ hasText: name });
        // TMDB's own find first.
        await expect(card(FOUND_NAME)).toHaveCount(1, { timeout: 30_000 });

        /** From the card named `from`: ⋯ → the correction, in `mode`. */
        const correct = async (
            from: string,
            choose: (dialog: ReturnType<Page['getByRole']>) => Promise<void>
        ) => {
            await card(from).click();
            await page.locator('[data-testid="vod-more-menu"]').click();
            await page.getByTestId('tmdb-match-menu').click();
            const dialog = page.getByRole('dialog');
            // The dialog says the choice is every copy's.
            await expect(dialog.locator('.match-scope')).toContainText(
                'toutes les copies de ce titre'
            );
            await choose(dialog);
            await dialog
                .getByRole('button', { name: 'Enregistrer', exact: true })
                .click();
            await expect(dialog).toBeHidden();
            await page.getByTestId('workspace-header-back').click();
        };

        // A film chosen in TMDB: the card wears its French name at once.
        await correct(FOUND_NAME, async (dialog) => {
            await dialog.locator('.match-search input').fill('Le Bon Choix');
            await dialog
                .locator(`[data-testid="tmdb-match-result-${CHOSEN_ID}"]`)
                .click();
        });
        await expect(card(CHOSEN_NAME)).toHaveCount(1, { timeout: 20_000 });
        await expect(card(FOUND_NAME)).toHaveCount(0);

        // « Données du fournisseur »: the provider's name, no TMDB one.
        await correct(CHOSEN_NAME, (dialog) =>
            dialog
                .getByRole('button', {
                    name: 'Données du fournisseur',
                    exact: true,
                })
                .click()
        );
        await expect(card(providerName)).toHaveCount(1, { timeout: 20_000 });
        await expect(card(CHOSEN_NAME)).toHaveCount(0);
        await expect(card(FOUND_NAME)).toHaveCount(0);

        // « Automatique »: TMDB's own find again.
        await correct(providerName, (dialog) =>
            dialog
                .getByRole('button', { name: 'Automatique', exact: true })
                .click()
        );
        await expect(card(FOUND_NAME)).toHaveCount(1, { timeout: 20_000 });
        await expect(card(CHOSEN_NAME)).toHaveCount(0);
    } finally {
        await closeElectronApp(app);
    }
});

/**
 * C204 d (Hugo, C260 1: « les homonymes avec leur affiche, leur année ET leur
 * réalisateur »): each row of the correction says who made it, asked for the
 * rows shown only — a page of 20 namesakes asks no 20 credits at once.
 */
test('@electron @tmdb @tmdb-match C204 d: each row shown says who made it, asked for the rows shown only', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(150_000);
    await resetMockServers(request, ['xtream']);
    const fixture = await fetchXtreamVodFixture(request);
    const title = getXtreamTitle(fixture.items[0]);
    // A page of namesakes, as TMDB answers a common title: 20 rows.
    const ids = Array.from({ length: 20 }, (_, index) => 5000 + index);
    const credits: number[] = [];
    const app = await launchElectronApp(dataDir);
    try {
        const page = app.mainWindow;
        await page.route('https://api.themoviedb.org/**', (route) => {
            const url = new URL(route.request().url());
            const made = url.pathname.match(/\/movie\/(\d+)\/credits$/);
            if (made) {
                credits.push(Number(made[1]));
                return route.fulfill({
                    json: {
                        crew: [
                            { job: 'Director', name: `Director ${made[1]}` },
                            { job: 'Writer', name: 'Some Writer' },
                        ],
                    },
                });
            }
            if (url.pathname.includes('/search/')) {
                const query = fold(url.searchParams.get('query') ?? '');
                return route.fulfill({
                    json: {
                        results: query.includes('namesake')
                            ? ids.map((id, index) => ({
                                  id,
                                  title: 'Synthetic Namesake',
                                  original_title: 'Synthetic Namesake',
                                  release_date: `${1990 + index}-01-01`,
                              }))
                            : [],
                    },
                });
            }
            return route.fulfill({
                json: {
                    id: 1,
                    title,
                    original_title: title,
                    overview: 'Synthetic description.',
                    credits: { cast: [], crew: [] },
                },
            });
        });
        await addXtreamPortal(page, {
            username: 'minimal',
            password: 'minimal',
        });
        await waitForXtreamWorkspaceReady(page);
        await openSettings(page);
        await openSettingsSection(page, 'tmdb');
        await setSwitch(
            page.getByTestId('tmdb-enabled').getByRole('switch'),
            true
        );
        await page.getByTestId('tmdb-api-key').fill('fictional-e2e-key');
        await saveSettings(page);
        await page.goBack();
        await expect(page).toHaveURL(/\/workspace\/xtreams\//);
        await openWorkspaceSection(page, 'Movies');
        await clickCategoryByNameExact(page, fixture.categoryName);
        await gridTitles(page)
            .filter({ hasText: title.split(':')[0] })
            .first()
            .click();
        await page.locator('[data-testid="vod-more-menu"]').click();
        await page.getByTestId('tmdb-match-menu').click();
        const dialog = page.getByRole('dialog');
        await dialog.locator('.match-search input').fill('Synthetic Namesake');
        const rows = dialog.locator('.match-result');
        await expect(rows).toHaveCount(20);
        await expect(rows.first()).toContainText(
            `Directed by Director ${ids[0]}`
        );
        // The measure: how many rows the dialog shows at once, its own
        // scrolling and the window both clipping.
        const shown = await rows.evaluateAll(
            (all) =>
                all.filter((row) => {
                    const box = row.getBoundingClientRect();
                    let top = Math.max(box.top, 0);
                    let bottom = Math.min(box.bottom, window.innerHeight);
                    for (
                        let node = row.parentElement;
                        node;
                        node = node.parentElement
                    ) {
                        if (
                            /auto|scroll|hidden/.test(
                                getComputedStyle(node).overflowY
                            )
                        ) {
                            const clip = node.getBoundingClientRect();
                            top = Math.max(top, clip.top);
                            bottom = Math.min(bottom, clip.bottom);
                        }
                    }
                    return bottom > top;
                }).length
        );
        console.log(`[C204 d] rows shown at once: ${shown} of 20`);
        expect(shown).toBeGreaterThan(0);
        expect(shown).toBeLessThan(20);
        // Only the rows shown were asked, once each.
        await expect.poll(() => new Set(credits).size).toBeGreaterThan(0);
        expect(new Set(credits).size).toBeLessThanOrEqual(shown);
        expect(credits).toHaveLength(new Set(credits).size);
        expect(credits).not.toContain(ids[19]);
        // Scrolled to the last: it is asked then, and says who made it.
        await rows.last().scrollIntoViewIfNeeded();
        await expect(rows.last()).toContainText(
            `Directed by Director ${ids[19]}`
        );
        expect(credits).toContain(ids[19]);
        // Typed again: the names come back, nothing is asked twice.
        await dialog.locator('.match-search input').fill('Synthetic Namesakes');
        await expect(rows).toHaveCount(20);
        await expect(rows.first()).toContainText(
            `Directed by Director ${ids[0]}`
        );
        expect(credits).toHaveLength(new Set(credits).size);
    } finally {
        await closeElectronApp(app);
    }
});
