import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    fillWorkspaceSearch,
    launchElectronApp,
    openGlobalFavorites,
    resetMockServers,
    switchUnifiedCollectionContent,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import type { Page } from '@playwright/test';
import { xtreamPlaylistIdFromUrl } from './xtream-import-wait';

/** Enter in the bar's loupe with nothing typed: the account's search. */
async function openAccountSearch(page: Page): Promise<void> {
    await fillWorkspaceSearch(page, '', { submit: true });
    await expect(page).toHaveURL(/\/workspace\/xtreams\/[^/]+\/search/);
}

// ---------------------------------------------------------------------------
// Seen by the 5 in global search on 22 Nov 2026 at 00:09: « FR - Dune
// (2021) » where Films, Series, the new titles and the sheets write « Dune
// (2021) » under a poster framed « FR ». The old search card did too
// (`MediaCard.tsx:318`, `TitreMedia avecLangue={false}`). The `pays` portal
// names its films « FR - Love Island (US) (2019) », « … (GB) (2019) »: with
// several accounts to search, the closing country stays as written (D798).
// ---------------------------------------------------------------------------

test.describe('Aurora: a search result is named as Films names it', () => {
    test('writes the name without « FR - » and frames « FR » on the poster', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(180_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        const cards = page.locator(
            'app-search-results .results-grid app-content-card'
        );
        try {
            await page.setViewportSize({ width: 1600, height: 900 });
            await addXtreamPortal(page, { username: 'pays', password: 'pays' });
            await waitForXtreamWorkspaceReady(page);
            // The global search page left the app (R3, C215 a): the
            // account's own search, by the bar's loupe (C218 a).
            await openAccountSearch(page);
            await fillWorkspaceSearch(page, 'Love Island');

            const us = cards.filter({
                has: page.locator('h3', {
                    hasText: /^\s*Love Island \(US\) \(2019\)\s*$/u,
                }),
            });
            await expect(us).toHaveCount(1, { timeout: 30_000 });
            await expect(
                cards.filter({
                    has: page.locator('h3', {
                        hasText: /^\s*Love Island \(GB\) \(2019\)\s*$/u,
                    }),
                })
            ).toHaveCount(1);
            // No name keeps its language tag.
            const names = await cards.locator('h3').allInnerTexts();
            expect(names.length).toBeGreaterThanOrEqual(2);
            expect(names.filter((name) => /^\s*FR\s*-/u.test(name))).toEqual(
                []
            );

            // « FR » framed on the poster's bottom right, as on Films.
            const frame = us.getByTestId('content-card-language');
            await expect(frame).toHaveText('FR');
            await expect(frame).toHaveAttribute('aria-hidden', 'true');
            const poster = await us.locator('.thumbnail-wrapper').boundingBox();
            const framed = await frame.boundingBox();
            expect(poster).not.toBeNull();
            expect(framed).not.toBeNull();
            if (poster && framed) {
                // 6px inside the frame (the poster's border may add one).
                for (const gap of [
                    poster.x + poster.width - (framed.x + framed.width),
                    poster.y + poster.height - (framed.y + framed.height),
                ]) {
                    expect(gap).toBeGreaterThanOrEqual(5.5);
                    expect(gap).toBeLessThanOrEqual(7.5);
                }
            }
            // Its button keeps the provider's name, the shown one in it.
            await expect(
                us.locator('.content-card__activation')
            ).toHaveAttribute('aria-label', 'FR - Love Island (US) (2019)');

            await page.mouse.move(0, 0);
            await page.screenshot({
                path: test.info().outputPath('recherche-noms-et-langue.png'),
            });
        } finally {
            await closeElectronApp(app);
        }
    });

    // Seen by the 5 on 22 Nov 2026 at 01:40, « Dune »: « Dans l'ombre des
    // dunes (2022) », of « VOD - RÉCEMMENT AJOUTER [FR] », framed « FR » on
    // Films and nothing in the search or the favourites. As Films does
    // (D1202), a name that tells no language wears its category's. The
    // `prefixes` account names its categories as providers do and its titles
    // carry no prefix.
    test('frames the language a title’s category names, in the search and the favourites', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(240_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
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
                    await window.electron.dbAddFavorite(film.id, id);
                }
                return chosen.map((film) => film.title);
            }, playlistId);
            expect(french).not.toBe(plain);
            for (const name of [french, plain]) {
                expect(name).not.toMatch(/^[A-Z]{2,3}\s*[-|:]/);
            }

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
                path: test.info().outputPath('recherche-langue-categorie.png'),
            });

            // « VOD » names no language: nothing framed.
            await fillWorkspaceSearch(page, plain);
            await expect(found(plain)).toHaveCount(1, { timeout: 30_000 });
            await expect(
                found(plain).getByTestId('content-card-language')
            ).toHaveCount(0);

            await openGlobalFavorites(page);
            await switchUnifiedCollectionContent(page, 'Movies');
            const favorite = (name: string) =>
                page.locator('app-content-card').filter({ hasText: name });
            await expect(favorite(french)).toHaveCount(1, { timeout: 20_000 });
            await expect(
                favorite(french).getByTestId('content-card-language')
            ).toHaveText('FR', { timeout: 20_000 });
            await expect(favorite(plain)).toHaveCount(1);
            await expect(
                favorite(plain).getByTestId('content-card-language')
            ).toHaveCount(0);
            await page.mouse.move(0, 0);
            await page.screenshot({
                path: test.info().outputPath('favoris-langue-categorie.png'),
            });
        } finally {
            await closeElectronApp(app);
        }
    });
});
