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
import { xtreamPlaylistIdFromUrl } from './xtream-import-wait';

// ---------------------------------------------------------------------------
// D1202 (Hugo, 21 Nov 2026 at 21:21: « meme les defauts rencontre sont aussi
// corriger ? »): on the home page, a film whose name tells no language wears
// the one its category names, as the old app's cards did (`MediaCard.tsx:80`,
// `langueDuTitre(nom, catégorie)`). The `prefixes` account names its
// categories as providers do (« FR - Policier », « VOD | Drame ») and its
// titles carry no prefix: one film of each, started and saved, shows « FR »
// on its poster for the first and nothing for the second, in Continue
// watching and in the favourites.
// ---------------------------------------------------------------------------

test.describe('Aurora: the home cards frame the language their category names', () => {
    test('frames « FR » on a film of « FR - Policier » and nothing on one of « VOD | Drame »', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(240_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        const resume = (name: string) =>
            page
                .getByTestId('dashboard-continue-watching-rail-card')
                .filter({ hasText: name });
        const favorite = (name: string) =>
            page
                .getByTestId('dashboard-favorite-vod-rail-card')
                .filter({ hasText: name });

        try {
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

            await goToDashboard(page);
            await expect(resume(french)).toHaveCount(1, { timeout: 20_000 });
            await expect(
                resume(french).locator('.rail__art-language')
            ).toHaveText('FR', { timeout: 20_000 });
            await expect(
                favorite(french).locator('.rail__art-language')
            ).toHaveText('FR');

            // « VOD » names no language: nothing framed.
            await expect(resume(plain)).toHaveCount(1);
            await expect(
                resume(plain).locator('.rail__art-language')
            ).toHaveCount(0);
            await expect(favorite(plain)).toHaveCount(1);
            await expect(
                favorite(plain).locator('.rail__art-language')
            ).toHaveCount(0);
        } finally {
            await closeElectronApp(app);
        }
    });
});
