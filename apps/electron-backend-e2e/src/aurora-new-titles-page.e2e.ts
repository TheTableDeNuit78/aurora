import type { Locator, Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    goToDashboard,
    openSettings,
    openSettingsSection,
    openWorkspaceSection,
    resetMockServers,
    saveSettings,
    setSwitch,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import {
    delayIpcChannel,
    holdIpcChannel,
    launchElectronWithChannelHolds,
} from './ipc-channel-hold';
import { watchPaintedText } from './painted-text.helpers';
import { xtreamPlaylistIdFromUrl } from './xtream-import-wait';

/** What the page asks the database. */
const TITLES_QUESTION = 'DB_GET_CONTENT_BY_XTREAM_IDS';

/** Settings → General → « Français seul », saved. */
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

// ---------------------------------------------------------------------------
// 3R-NOUVEAUTES-ECRAN (C371 1 A and 2 b; Hugo, 5 Dec 2026 at 20:59, his go
// at 21:03: « fait le 1 »): the « Nouveautés » page the new titles' message
// opens, with the titles the last update brought; « Nouveautés › » on the
// dashboard's two rows while they are kept. The update's own list is proven
// by jest (xtream-daily-update-runtime.spec.ts); here, the list kept as the
// runtime keeps it, and the app around it.
// ---------------------------------------------------------------------------

/** The account and the provider's ids of a row's cards. */
async function railTitles(rail: Locator) {
    const hrefs = await rail
        .locator('a.rail__card-link')
        .evaluateAll((links) =>
            links.map((link) => link.getAttribute('href') ?? '')
        );
    const found = hrefs
        .map((href) =>
            /\/xtreams\/([^/]+)\/(?:vod|series)\/[^/]+\/([^/?#]+)/.exec(href)
        )
        .filter((match): match is RegExpExecArray => match !== null);
    return {
        playlistId: found[0]?.[1] ?? '',
        ids: [...new Set(found.map((match) => Number(match[2])))],
    };
}

test.describe('Aurora « Nouveautés »: the last update’s new titles', () => {
    test('the dashboard opens it; its chips, a poster and « All movies » sorted by the newest, for this visit only; empty once its titles are gone; and it follows « Français seul » and hidden categories', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(240_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronWithChannelHolds(dataDir, [
            TITLES_QUESTION,
        ]);
        const page = app.mainWindow;
        try {
            await addXtreamPortal(page, {
                username: 'nouveautes',
                password: 'nouveautes',
            });
            await waitForXtreamWorkspaceReady(page);
            await goToDashboard(page);

            const moviesRail = page.getByTestId(
                'dashboard-xtream-recently-added-rail'
            );
            const seriesRail = page.getByTestId(
                'dashboard-xtream-recent-series-rail'
            );
            await expect(moviesRail).toBeVisible({ timeout: 20_000 });
            await expect(seriesRail).toBeVisible();
            const newTitlesLink = page.getByTestId(
                'dashboard-xtream-recently-added-rail-new-titles'
            );
            // No update brought new titles yet: no link.
            await expect(newTitlesLink).toHaveCount(0);

            const films = await railTitles(moviesRail);
            const shows = await railTitles(seriesRail);
            expect(films.ids.length).toBeGreaterThan(1);
            expect(shows.ids.length).toBeGreaterThan(0);
            const movieIds = films.ids.slice(0, 2);
            const seriesIds = shows.ids.slice(0, 1);

            // Its titles are asked before the click, and in its first
            // picture (5-NOUVEAUTES-PRETES-AVANT-LE-CLIC-F7).
            const ahead = await holdIpcChannel(app, TITLES_QUESTION);
            // As the runtime keeps it after an update; then his saved order.
            await page.evaluate(
                ({ playlistId, movies, series }) => {
                    localStorage.setItem(
                        'xtream-new-titles-list',
                        JSON.stringify({
                            at: Date.now(),
                            accounts: [{ playlistId, movies, series }],
                        })
                    );
                    localStorage.setItem(
                        'xtream-category-sort-mode',
                        'name-asc'
                    );
                    dispatchEvent(new Event('xtream-new-titles-list'));
                },
                {
                    playlistId: films.playlistId,
                    movies: movieIds,
                    series: seriesIds,
                }
            );
            await expect(newTitlesLink).toHaveText(/New titles/);
            await expect(
                page.getByTestId(
                    'dashboard-xtream-recent-series-rail-new-titles'
                )
            ).toBeVisible();

            await ahead.waitUntilHeld();
            await ahead.release();
            // Their answers, from the database beside the app.
            await page.waitForTimeout(1_000);
            await delayIpcChannel(app, TITLES_QUESTION, 2_000);
            const chips = {
                items: '[data-test-id="new-titles-page"]',
                named: 'New titles',
                text: '[data-test-id="new-titles-chip-all"] b',
            };
            const first = await watchPaintedText(page, chips);
            await newTitlesLink.click();
            await expect(page).toHaveURL(/\/workspace\/new-titles$/);
            await expect.poll(first).toEqual(['3']);
            await delayIpcChannel(app, TITLES_QUESTION, 0);
            const screen = page.getByTestId('new-titles-page');
            await expect(screen.locator('h1')).toHaveText('New titles');
            await expect(page.getByTestId('new-titles-subtitle')).toContainText(
                'Added to'
            );
            // The bar keeps the account's Films / Séries / Direct, as on
            // Favoris (they vanished in the exe at 22:07).
            for (const tab of ['movies', 'series', 'live']) {
                await expect(page.getByTestId(`bar-tab-${tab}`)).toBeVisible();
            }
            const grids = screen.locator('app-grid-list');
            const cards = grids.locator('mat-card');
            await expect(grids).toHaveCount(2);
            // Each title once, films then series.
            await expect(grids.nth(0).locator('mat-card')).toHaveCount(2);
            await expect(grids.nth(1).locator('mat-card')).toHaveCount(1);
            await expect(page.getByTestId('new-titles-chip-all')).toContainText(
                '3'
            );

            // « Series » only hides the films: « All » shows the same cards
            // again, at the same place (5-NOUVEAUTES-TOUT-CARTES-GARDEES-F7).
            const film = grids.nth(0).locator('mat-card').first();
            const place = await film.boundingBox();
            await film.evaluate((card) => card.setAttribute('data-same', ''));
            await page.getByTestId('new-titles-chip-series').click();
            await expect(page.getByTestId('new-titles-movies')).toBeHidden();
            await expect(page.getByTestId('new-titles-series')).toBeVisible();
            await expect(cards.filter({ visible: true })).toHaveCount(1);
            await page.getByTestId('new-titles-chip-all').click();
            await expect(cards.filter({ visible: true })).toHaveCount(3);
            await expect(film).toHaveAttribute('data-same', '');
            expect(await film.boundingBox()).toEqual(place);

            // As narrow as a phone too, the page its sheet bounds keeps its
            // height: closed up, no poster would be on the screen
            // (5-MOLETTE-NOUVEAUTES-GRILLE-ENTIERE-F3).
            const wide = await page.evaluate(() => ({
                width: innerWidth,
                height: innerHeight,
            }));
            await page.setViewportSize({ width: 390, height: 844 });
            await expect(film).toBeInViewport();
            await page.screenshot({
                path: test.info().outputPath('nouveautes-telephone.png'),
            });
            await page.setViewportSize(wide);
            await expect.poll(() => film.boundingBox()).toEqual(place);

            // A poster opens its sheet, as on Films; Back comes here again.
            await grids.nth(0).locator('mat-card').first().click();
            await expect(page).toHaveURL(
                new RegExp(
                    `/xtreams/${films.playlistId}/vod/[^/]+/(${movieIds.join('|')})$`
                )
            );
            // Its titles are in the first picture: it came empty, and waited
            // for the database (5-NOUVEAUTES-REVENUE-DES-LA-1RE-IMAGE-F4). Two
            // seconds away here: a test's small one answers before the first
            // picture is painted.
            await delayIpcChannel(app, TITLES_QUESTION, 2_000);
            const counted = await watchPaintedText(page, chips);
            await page.goBack();
            await expect(page).toHaveURL(/\/workspace\/new-titles$/);
            await expect(grids).toHaveCount(2);
            await page.screenshot({
                path: test.info().outputPath('nouveautes-revenue.png'),
            });
            await expect.poll(counted).toEqual(['3']);
            await delayIpcChannel(app, TITLES_QUESTION, 0);

            // One « Retour », the header's (both showed in the exe at 21:48),
            // back to where we came from.
            // The whole name, not a part: a poster here is « Sexyback… ».
            await expect(
                screen.getByRole('button', { name: /^\s*back\s*$/i })
            ).toHaveCount(0);
            await expect(
                screen.locator('header').getByRole('button')
            ).toHaveCount(0);
            const back = page.getByTestId('workspace-header-back');
            await expect(back).toHaveCount(1);
            await back.click();
            await expect(page).toHaveURL(/\/workspace\/dashboard/);
            await newTitlesLink.click();
            await expect(grids).toHaveCount(2);

            // « All movies »: Films sorted by the newest, his order unwritten…
            await page.getByTestId('new-titles-all-movies').click();
            await expect(page).toHaveURL(
                new RegExp(`/xtreams/${films.playlistId}/vod$`)
            );
            const sort = page.getByTestId('catalog-sort-select');
            await expect(sort).toHaveValue('date-desc', { timeout: 20_000 });
            expect(
                await page.evaluate(() =>
                    localStorage.getItem('xtream-category-sort-mode')
                )
            ).toBe('name-asc');

            // …and Films opened again keeps his own.
            await goToDashboard(page);
            await openWorkspaceSection(page, 'Movies');
            await expect(sort).toHaveValue('name-asc', { timeout: 20_000 });

            // Titles all gone from the provider since: the empty page and its
            // two ways in.
            await goToDashboard(page);
            expect(films.playlistId).not.toBe('');
            // Ids the provider no longer lists.
            await page.evaluate((id) => {
                localStorage.setItem(
                    'xtream-new-titles-list',
                    JSON.stringify({
                        at: Date.now(),
                        accounts: [
                            {
                                playlistId: id,
                                movies: [987654321],
                                series: [987654322],
                            },
                        ],
                    })
                );
                dispatchEvent(new Event('xtream-new-titles-list'));
            }, films.playlistId);
            await newTitlesLink.click();
            await expect(page).toHaveURL(/\/workspace\/new-titles$/);
            const empty = page.getByTestId('new-titles-empty');
            await expect(empty).toBeVisible({ timeout: 20_000 });
            await expect(empty).toContainText('Nothing new yet');
            await expect(page.getByTestId('new-titles-chips')).toHaveCount(0);

            await page.getByTestId('new-titles-empty-series').click();
            await expect(page).toHaveURL(/\/xtreams\/[^/]+\/series$/);
            await expect(sort).toHaveValue('date-desc', { timeout: 20_000 });

            // C372 (Hugo, 5 Dec 2026 at 22:19: « si loption francaisest coche
            // que les films francophone si pas coche tout les films/series »):
            // the `langues` portal heads its films "FR - " or "DE - ".
            // « Français seul » on: only the French new film; unticked, the
            // German one too; a hidden category, none.
            const openNewTitles = async (rail = 'recently-added') => {
                await goToDashboard(page);
                await page
                    .getByTestId(`dashboard-xtream-${rail}-rail-new-titles`)
                    .click();
                await expect(page).toHaveURL(/\/workspace\/new-titles$/);
            };
            await addXtreamPortal(page, {
                name: 'Languages account',
                username: 'langues',
                password: 'langues',
            });
            await waitForXtreamWorkspaceReady(page);
            expect(xtreamPlaylistIdFromUrl(page.url())).toBeTruthy();
            const playlistId = xtreamPlaylistIdFromUrl(page.url()) as string;

            // Unticked, the catalog gives the German films too.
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
                // As the runtime keeps them after an update: all of them.
                localStorage.setItem(
                    'xtream-new-titles-list',
                    JSON.stringify({
                        at: Date.now(),
                        accounts: [
                            {
                                playlistId: id,
                                movies: chosen.map((film) => film.xtream_id),
                                series: [],
                            },
                        ],
                    })
                );
                dispatchEvent(new Event('xtream-new-titles-list'));
                return {
                    titles: chosen.map((film) => film.title.slice(5)),
                    frenchCategory: chosen[1].category_id,
                };
            }, playlistId);
            const [german, french] = names.titles;

            // The page's own posters (`app-grid-list`), the language a badge.
            const card = (title: string) => cards.filter({ hasText: title });
            await openNewTitles();
            await expect(cards).toHaveCount(2, { timeout: 20_000 });
            await expect(card(german)).toHaveCount(1);

            // Ticked: the German film leaves the page, the French one stays.
            await setFrenchContentOnly(page, true);
            await openNewTitles();
            await expect(card(french)).toHaveCount(1, { timeout: 20_000 });
            await expect(cards).toHaveCount(1);
            await expect(card(german)).toHaveCount(0);

            // He hides the French film's category: it leaves too, as
            // everywhere else (C372 B; Hugo, 22:37: « B et go »).
            await page.evaluate(
                (categoryId) =>
                    window.electron.dbUpdateCategoryVisibility(
                        [categoryId],
                        true
                    ),
                names.frenchCategory
            );
            // No film left to show, the films row is gone: the series' link.
            await openNewTitles('recent-series');
            await expect(page.getByTestId('new-titles-empty')).toBeVisible({
                timeout: 20_000,
            });
            await expect(cards).toHaveCount(0);
        } finally {
            await closeElectronApp(app);
        }
    });
});
