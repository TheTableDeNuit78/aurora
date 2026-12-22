import type { Locator, Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronApp,
    contentCardByTitle,
    expect,
    goToDashboard,
    launchElectronApp,
    openGlobalFavorites,
    openSettings,
    openSettingsSection,
    resetMockServers,
    saveSettings,
    setSwitch,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import { xtreamPlaylistIdFromUrl } from './xtream-import-wait';

// ---------------------------------------------------------------------------
// "Show French content only", on by default (Hugo, 17 Nov 2026 at 14:30:
// « il ne cache pas auto toutes les langues étrangères » ; 20:15: « quand je
// decoche il me remet tout les langues » ; 20:30: « je veux que ca se met a
// jour direct donc totu les trucs etrangers se cache direct pareil dans la
// vitrine » ; « partout »). The `langues` portal heads 2 films and 2 series
// out of 6 "FR - ", the rest "DE - ": ticked, no German title anywhere;
// unticked, they are back — on the home page, in its showcase and in the
// films — at once, without a restart.
// ---------------------------------------------------------------------------

/** The language labels a home page area shows ("FR", "DE"). */
function languages(area: Locator, selector: string): Promise<string[]> {
    return area
        .locator(selector)
        .evaluateAll((labels) =>
            labels.map((label) => (label.textContent ?? '').trim())
        );
}

async function setFrenchContentOnly(page: Page, on: boolean): Promise<void> {
    await openSettings(page);
    await openSettingsSection(page, 'general');
    const toggle = page.locator(
        '[data-test-id="show-french-content-only-toggle"] [role="switch"]'
    );
    await toggle.scrollIntoViewIfNeeded();
    await setSwitch(toggle, on);
    await saveSettings(page);
}

test.describe('Aurora: "Show French content only" applies at once', () => {
    test('hides the German titles, brings them back and hides them again, without a restart', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(240_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        const hero = page.getByTestId('dashboard-hero');
        const newMovies = page.getByTestId('dashboard-xtream-recently-added-rail');
        const newSeries = page.getByTestId('dashboard-xtream-recent-series-rail');
        const films = page.locator('app-category-content-view mat-card');

        const homeLanguages = async () => [
            ...(await languages(hero, '.hero__language')),
            ...(await languages(newMovies, '.rail__art-language')),
            ...(await languages(newSeries, '.rail__art-language')),
        ];
        const expectHome = async (german: boolean) => {
            await goToDashboard(page);
            await expect(newMovies).toBeVisible({ timeout: 20_000 });
            await expect(newSeries).toBeVisible();
            await expect(hero).toBeVisible();
            // The rows and the showcase load on their own: wait for them.
            await expect
                .poll(async () => (await homeLanguages()).includes('DE'), {
                    timeout: 20_000,
                })
                .toBe(german);
            const shown = await homeLanguages();
            expect(shown).toContain('FR');
            if (!german) {
                expect(shown.every((language) => language === 'FR')).toBe(
                    true
                );
            }
        };
        const expectFilms = async (count: number) => {
            await newMovies
                .getByTestId('dashboard-xtream-recently-added-rail-manage-all')
                .click();
            await expect(page).toHaveURL(/\/workspace\/xtreams\/[^/]+\/vod$/);
            await expect(films).toHaveCount(count, { timeout: 20_000 });
        };

        try {
            await addXtreamPortal(page, {
                username: 'langues',
                password: 'langues',
            });
            await waitForXtreamWorkspaceReady(page);

            // On by default: the French titles only.
            await expectHome(false);
            await expectFilms(2);

            // Unticked: every language, at once.
            await setFrenchContentOnly(page, false);
            await expectHome(true);
            await expectFilms(6);

            // Ticked again: the German titles leave at once.
            await setFrenchContentOnly(page, true);
            await expectHome(false);
            await expectFilms(2);
        } finally {
            await closeElectronApp(app);
        }
    });

    // Choice C56 B (Hugo, 18 Nov 2026 at 01:07: « Je ne vais jamais regarder
    // des séries ou films étrangers. Tu peux me cacher les favoris, les
    // reprises, etc. »): what he started or saved follows the option too —
    // hidden, never removed, its progress kept (« NE jamais sup la
    // progression », 17 Nov at 21:34).
    test('hides a German film he started and saved, and gives it back with its progress, without a restart', async ({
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
                username: 'langues',
                password: 'langues',
            });
            await waitForXtreamWorkspaceReady(page);
            const playlistId = xtreamPlaylistIdFromUrl(page.url());
            if (!playlistId)
                throw new Error('Xtream playlist route is missing');

            // Unticked, the catalog gives the German films too: start one of
            // each language and save both.
            await setFrenchContentOnly(page, false);
            const names = await page.evaluate(async (id) => {
                const films = await window.electron.dbGetContent(id, 'movie');
                const pick = (language: string) => {
                    const film = films.find((row) =>
                        row.title.startsWith(`${language} - `)
                    );
                    if (!film) throw new Error(`No ${language} film`);
                    return film;
                };
                const chosen = [pick('DE'), pick('FR')];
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
                return chosen.map((film) => film.title.slice(5));
            }, playlistId);
            const [german, french] = names;

            const expectHome = async (shown: boolean) => {
                await goToDashboard(page);
                await expect(resume(french)).toBeVisible({ timeout: 20_000 });
                await expect(favorite(french)).toBeVisible();
                await expect(resume(german)).toHaveCount(shown ? 1 : 0);
                await expect(favorite(german)).toHaveCount(shown ? 1 : 0);
            };
            const expectFavoritesPage = async (shown: boolean) => {
                await openGlobalFavorites(page);
                await expect(
                    contentCardByTitle(page, french).first()
                ).toBeVisible({ timeout: 20_000 });
                await expect(contentCardByTitle(page, german)).toHaveCount(
                    shown ? 1 : 0
                );
            };

            await expectHome(true);
            await expectFavoritesPage(true);

            // Ticked: the German film leaves Continue watching, the
            // favorites rail and the favorites page, at once.
            await setFrenchContentOnly(page, true);
            await expectHome(false);
            await expectFavoritesPage(false);

            // Unticked: it is back where it was, with its progress.
            await setFrenchContentOnly(page, false);
            await expectHome(true);
            await expect(
                resume(german).locator('.rail__art-progress')
            ).toBeVisible();
            await expectFavoritesPage(true);
        } finally {
            await closeElectronApp(app);
        }
    });
});
