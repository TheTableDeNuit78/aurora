import type { Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    fillWorkspaceSearch,
    goToDashboard,
    launchElectronApp,
    openGlobalFavorites,
    openWorkspaceSection,
    resetMockServers,
    switchUnifiedCollectionContent,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import { xtreamPlaylistIdFromUrl } from './xtream-import-wait';

// ---------------------------------------------------------------------------
// D1202 (Hugo, 21 Nov 2026 at 21:21: « meme les defauts rencontre sont aussi
// corriger ? »): a title whose name tells no language wears the one its
// category names, as the old app's cards and sheets did (`MediaCard.tsx:80`,
// `langueDuTitre(nom, catégorie)`, MovieDetailPage.tsx:277,
// SeriesDetailPage.tsx:378). The `prefixes` account names its categories as
// providers do (« FR - Policier », « VOD | Drame ») and its titles carry no
// prefix. One launch reads it everywhere a title shows: Films and Series and
// their sheets; the search and the favourites (seen by the 5 on 22 Nov 2026
// at 01:40, « Dune »: « Dans l'ombre des dunes (2022) », of « VOD - RÉCEMMENT
// AJOUTER [FR] », framed « FR » on Films and nothing there); the home page's
// Continue watching and favourites.
// ---------------------------------------------------------------------------

const kinds = [
    { section: 'Movies', segment: 'vod', db: 'movies' },
    { section: 'Series', segment: 'series', db: 'series' },
] as const;

/** Enter in the bar's loupe with nothing typed: the account's search. */
async function openAccountSearch(page: Page): Promise<void> {
    await fillWorkspaceSearch(page, '', { submit: true });
    await expect(page).toHaveURL(/\/workspace\/xtreams\/[^/]+\/search/);
}

/**
 * The column's category of that name, opened — its address ends with `id`, the
 * stored row's. A grouped one shows « Policier » under « FR » with the whole
 * name in its title; it may sit below the window. Clicked again until the
 * address follows: just back from a page, the column is still being drawn.
 */
async function openCategory(
    page: Page,
    name: string,
    id: string
): Promise<void> {
    await expect
        .poll(
            () =>
                page.evaluate(
                    ({ wanted, id }) => {
                        if (location.href.endsWith(`/${id}`)) return true;
                        [
                            ...document.querySelectorAll<HTMLElement>(
                                'app-workspace-context-panel .category-item'
                            ),
                        ]
                            .find(
                                (item) =>
                                    item.getAttribute('title') === wanted ||
                                    item
                                        .querySelector('.nav-item-label')
                                        ?.textContent?.trim() === wanted
                            )
                            ?.click();
                        return false;
                    },
                    { wanted: name, id }
                ),
            { timeout: 30_000, intervals: [500] }
        )
        .toBe(true);
}

test.describe('Aurora: the language a category names, wherever its titles show', () => {
    test('« FR - Policier » says « FR », « Documentaires » and « VOD | Drame » nothing: the sheets, the search, the favourites, the home page', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(300_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        const cards = page.locator('app-grid-list mat-card');
        const chip = page.locator('[data-test-id="detail-language"]');
        const resume = (name: string) =>
            page
                .getByTestId('dashboard-continue-watching-rail-card')
                .filter({ hasText: name });
        const homeFavorite = (name: string) =>
            page
                .getByTestId('dashboard-favorite-vod-rail-card')
                .filter({ hasText: name });

        try {
            await page.setViewportSize({ width: 1600, height: 900 });
            await addXtreamPortal(page, {
                username: 'prefixes',
                password: 'prefixes',
            });
            await waitForXtreamWorkspaceReady(page);
            const playlistId = xtreamPlaylistIdFromUrl(page.url());
            if (!playlistId)
                throw new Error('Xtream playlist route is missing');

            await test.step('a film and a series, their card then their sheet', async () => {
                for (const kind of kinds) {
                    await openWorkspaceSection(page, kind.section);
                    const section = new RegExp(
                        `/xtreams/([^/]+)/${kind.segment}`
                    );
                    await expect(page).toHaveURL(section, { timeout: 30_000 });
                    const playlistId = section.exec(page.url())?.[1] ?? '';
                    const ids = await page.evaluate(
                        async ({ playlistId, type }) => {
                            const rows = (await window.electron.dbGetCategories(
                                decodeURIComponent(playlistId),
                                type
                            )) as { id: number; name: string }[];
                            const id = (name: string) =>
                                String(
                                    rows.find((row) => row.name === name)?.id
                                );
                            return {
                                french: id('FR - Policier'),
                                none: id('Documentaires'),
                            };
                        },
                        { playlistId, type: kind.db }
                    );

                    const cases = [
                        { name: 'FR - Policier', id: ids.french, chip: 'FR' },
                        // Films only: one category with no language is enough.
                        ...(kind.segment === 'vod'
                            ? [
                                  {
                                      name: 'Documentaires',
                                      id: ids.none,
                                      chip: null,
                                  },
                              ]
                            : []),
                    ];
                    for (const entry of cases) {
                        await openCategory(page, entry.name, entry.id);
                        await expect(page).toHaveURL(
                            new RegExp(`/${kind.segment}/${entry.id}$`)
                        );
                        await expect(cards).toHaveCount(2, { timeout: 30_000 });
                        const title = (
                            (await cards
                                .first()
                                .locator('.title')
                                .textContent()) ?? ''
                        ).trim();
                        // The title itself names no language.
                        expect(title).not.toMatch(/^(FR|EN|DE)\b/);
                        // Its card wears its category's (the grid's
                        // `categoryNames`, as the old `MediaCard.tsx:80`).
                        const cardChip = cards
                            .first()
                            .locator('[data-test-id="grid-card-language"]');
                        if (entry.chip) {
                            await expect(cardChip).toHaveText(entry.chip, {
                                timeout: 30_000,
                            });
                        } else {
                            await expect(cardChip).toHaveCount(0);
                        }
                        await cards.first().click();
                        await expect(page).toHaveURL(
                            new RegExp(`/${kind.segment}/${entry.id}/[^/]+$`),
                            { timeout: 30_000 }
                        );
                        if (entry.chip) {
                            await expect(chip).toHaveText(entry.chip, {
                                timeout: 30_000,
                            });
                        } else {
                            await expect(
                                page.locator('h1').first()
                            ).toBeVisible({
                                timeout: 30_000,
                            });
                            await expect(chip).toHaveCount(0);
                        }
                        if (entry !== cases[cases.length - 1]) {
                            // Back to the category, for the next one.
                            await page.keyboard.press('Escape');
                            await expect(page).toHaveURL(
                                new RegExp(`/${kind.segment}/${entry.id}$`),
                                { timeout: 30_000 }
                            );
                        }
                    }
                }
            });

            // Back on Films, as after the import.
            await openWorkspaceSection(page, 'Movies');
            // A title's `category_id` is its category's row id.
            const [french, plain] = await page.evaluate(async (id) => {
                const [films, categories] = await Promise.all([
                    window.electron.dbGetContent(id, 'movie'),
                    window.electron.dbGetAllCategories(id, 'movies'),
                ]);
                const pick = (name: string) => {
                    const category = categories.find(
                        (row) => row.name === name
                    );
                    const film =
                        category &&
                        films.find((row) => row.category_id === category.id);
                    if (!film) throw new Error(`No film in ${name}`);
                    return film;
                };
                const chosen = [pick('FR - Policier'), pick('VOD | Drame')];
                for (const film of chosen) {
                    await window.electron.dbAddRecentItem(film.id, id);
                    await window.electron.dbSavePlaybackPosition(id, {
                        contentXtreamId: film.xtream_id,
                        contentType: 'vod',
                        positionSeconds: 1200,
                        durationSeconds: 7200,
                    });
                    await window.electron.dbAddFavorite(film.id, id);
                }
                return chosen.map((film) => film.title);
            }, playlistId);
            // Two films, and names that tell no language of their own.
            expect(french).not.toBe(plain);
            for (const name of [french, plain]) {
                expect(name).not.toMatch(/^[A-Z]{2,3}\s*[-|:]/);
            }

            await test.step('the search', async () => {
                const exactly = (name: string) =>
                    new RegExp(
                        `^\\s*${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`,
                        'u'
                    );
                const found = (name: string) =>
                    page
                        .locator(
                            'app-search-results .results-grid app-content-card'
                        )
                        .filter({
                            has: page.locator('h3', { hasText: exactly(name) }),
                        });

                // The account's own search (R3, C215 a; C218 a).
                await openAccountSearch(page);
                await fillWorkspaceSearch(page, french);
                await expect(found(french)).toHaveCount(1, { timeout: 30_000 });
                await expect(
                    found(french).getByTestId('content-card-language')
                ).toHaveText('FR', { timeout: 20_000 });
                await page.mouse.move(0, 0);
                await page.screenshot({
                    path: test
                        .info()
                        .outputPath('recherche-langue-categorie.png'),
                });

                // « VOD » names no language: nothing framed.
                await fillWorkspaceSearch(page, plain);
                await expect(found(plain)).toHaveCount(1, { timeout: 30_000 });
                await expect(
                    found(plain).getByTestId('content-card-language')
                ).toHaveCount(0);
            });

            await test.step('the favourites', async () => {
                await openGlobalFavorites(page);
                await switchUnifiedCollectionContent(page, 'Movies');
                const favorite = (name: string) =>
                    page.locator('app-content-card').filter({ hasText: name });
                await expect(favorite(french)).toHaveCount(1, {
                    timeout: 20_000,
                });
                await expect(
                    favorite(french).getByTestId('content-card-language')
                ).toHaveText('FR', { timeout: 20_000 });
                await expect(favorite(plain)).toHaveCount(1);
                await expect(
                    favorite(plain).getByTestId('content-card-language')
                ).toHaveCount(0);
                await page.mouse.move(0, 0);
                await page.screenshot({
                    path: test
                        .info()
                        .outputPath('favoris-langue-categorie.png'),
                });
            });

            await test.step('the home page: Continue watching and the favourites', async () => {
                await goToDashboard(page);
                await expect(resume(french)).toHaveCount(1, {
                    timeout: 20_000,
                });
                await expect(
                    resume(french).locator('.rail__art-language')
                ).toHaveText('FR', { timeout: 20_000 });
                await expect(
                    homeFavorite(french).locator('.rail__art-language')
                ).toHaveText('FR');

                // « VOD » names no language: nothing framed.
                await expect(resume(plain)).toHaveCount(1);
                await expect(
                    resume(plain).locator('.rail__art-language')
                ).toHaveCount(0);
                await expect(homeFavorite(plain)).toHaveCount(1);
                await expect(
                    homeFavorite(plain).locator('.rail__art-language')
                ).toHaveCount(0);
            });
        } finally {
            await closeElectronApp(app);
        }
    });
});
