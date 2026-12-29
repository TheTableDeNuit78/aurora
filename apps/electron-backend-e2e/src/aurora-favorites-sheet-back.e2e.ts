import type { Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    openGlobalFavorites,
    openGlobalRecent,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import { brightestPoint, hoveredCard } from './card-hover.helpers';
import {
    holdIpcChannel,
    launchElectronWithChannelHolds,
} from './ipc-channel-hold';
import { openTitleFurtherDown, placeOnceBack } from './list-place.helpers';

// ---------------------------------------------------------------------------
// H26 4-R10 (window 1, 27 Nov 2026 at 12:10, the exe of 12:05: Favoris ›
// « FR Allen (2026) », its star taken off in its sheet, then « Retour »: the
// list still showed it, though its row was gone from the base). The page
// stays alive under the sheet and reloads on `iptvnator-favorites-changed`,
// which the grid's star sent and the sheet's did not.
// ---------------------------------------------------------------------------

/** Whether one title is a favourite, asked of the base by its sheet. */
const IS_FAVORITE = 'DB_IS_FAVORITE';

/** An account's favourites, as their page reads them. */
const FAVORITES = 'DB_GET_FAVORITES';

const filmCard = (page: Page, rank: number) =>
    page
        .locator('app-grid-list.category-content-grid--showcase mat-card')
        .nth(rank);

/** Stars the film card at `rank` of Films' first grid; its title. */
async function starFilm(page: Page, rank: number): Promise<string> {
    const card = filmCard(page, rank);
    await expect(card).toBeVisible({ timeout: 30_000 });
    const star = card.getByTestId('grid-card-fav');
    await expect(star).toHaveAttribute('aria-pressed', 'false', {
        timeout: 20_000,
    });
    await card.hover();
    await star.click();
    await expect(star).toHaveAttribute('aria-pressed', 'true');
    const title = ((await card.locator('.title').textContent()) ?? '').trim();
    expect(title).not.toBe('');
    return title;
}

test.describe('Favourites: a star taken off in a sheet (H26 4-R10)', () => {
    test('a film unstarred in its sheet is gone from Favourites on « Retour », the other one stays', async ({
        dataDir,
        request,
    }, testInfo) => {
        test.setTimeout(240_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronWithChannelHolds(dataDir, [
            IS_FAVORITE,
            FAVORITES,
        ]);
        const page = app.mainWindow;
        try {
            await page.setViewportSize({ width: 1600, height: 900 });
            await addXtreamPortal(page);
            await waitForXtreamWorkspaceReady(page);
            await page.getByTestId('bar-tab-movies').click();
            await expect(page).toHaveURL(/\/vod/);
            const kept = await starFilm(page, 0);
            const taken = await starFilm(page, 1);
            expect(taken).not.toBe(kept);

            // 5-FICHE-ETOILE-DE-LA-FICHE-D-AVANT-F3 (24 Dec 2026): opened
            // after a favourite's, a sheet showed its star lit until the base
            // had answered. The answer is held back here: the star is off.
            const sheetStar = page
                .locator('[data-testid="vod-favorite-toggle"]:visible')
                .first();
            const back = page.locator('[data-test-id="workspace-header-back"]');
            await filmCard(page, 0).click();
            await expect(sheetStar).toHaveAttribute('aria-pressed', 'true', {
                timeout: 20_000,
            });
            await back.click();
            await expect(filmCard(page, 2)).toBeVisible();
            const answer = await holdIpcChannel(app, IS_FAVORITE);
            await filmCard(page, 2).click();
            await expect(sheetStar).toBeVisible({ timeout: 20_000 });
            await answer.waitUntilHeld();
            await page.screenshot({
                path: testInfo.outputPath('film-after-a-favourite.png'),
            });
            await expect(sheetStar).toHaveAttribute('aria-pressed', 'false');
            await answer.release();
            await back.click();
            await expect(filmCard(page, 0)).toBeVisible();

            await openGlobalFavorites(page);
            const cover = (title: string) =>
                page
                    .locator('app-content-card.content-card--aurora')
                    .filter({ hasText: title });
            await expect(cover(kept)).toHaveCount(1, { timeout: 30_000 });
            await expect(cover(taken)).toHaveCount(1);

            // DEFAUT-FAVORIS-TITRE-NOIRCI-SOURIS (choice C677 B, 24 Dec 2026):
            // neither the veil nor the shadow darkens the name of the film
            // pointed at; the round stays at the card's middle.
            const name = cover(taken).locator('.card-info h3');
            const inkAtRest = await brightestPoint(name);
            await cover(taken).hover();
            await expect(cover(taken).locator('.content-card__veil')).toHaveCSS(
                'opacity',
                '1'
            );
            await page.waitForTimeout(300);
            await page.screenshot({
                path: testInfo.outputPath('favoris-sous-la-souris.png'),
            });
            expect(await brightestPoint(name)).toBeGreaterThan(
                inkAtRest * 0.95
            );
            // The card, not its grid cell: that one is as tall as a neighbour
            // whose name takes two lines.
            const pointed = await hoveredCard(
                cover(taken).locator('.content-card'),
                {
                    veil: '.content-card__veil',
                    poster: '.thumbnail-wrapper',
                    round: '.content-card__play',
                }
            );
            expect(pointed.veil).toEqual(pointed.poster);
            expect(pointed.round).toEqual([0, 0]);

            // The sheet opens over the page, at the same address
            // (`global-collection-route.component.ts`): the list stays alive.
            await cover(taken).locator('.content-card__activation').click();
            await expect(sheetStar).toHaveAttribute('aria-pressed', 'true', {
                timeout: 20_000,
            });
            await sheetStar.click();
            await expect(sheetStar).toHaveAttribute('aria-pressed', 'false');
            // The sheet stays open: its star can be put back.
            await page.waitForTimeout(1_500);
            await expect(sheetStar).toBeVisible();
            await expect(sheetStar).toHaveAttribute('aria-pressed', 'false');

            await back.click();
            const clicked = Date.now();
            await expect(cover(kept)).toBeVisible({ timeout: 10_000 });
            // Gone on « Retour », without leaving the page; the other stays.
            await expect(cover(taken)).toHaveCount(0, { timeout: 5_000 });
            console.log(
                `4-R10 : sorti de la liste ${Date.now() - clicked} ms après « Retour »`
            );
            await expect(page).toHaveURL(
                /\/workspace\/global-favorites(?:\?.*)?$/
            );
            await expect(cover(kept)).toHaveCount(1);

            // 5-FAVORIS-HISTORIQUE-DES-LE-SURVOL-F3 (24 Dec 2026): one star
            // more, and the list last seen is no longer the saved one: the
            // page opened grey until the base had answered. The pointer on
            // its tab asks from now on; the click's own answer is held back.
            await page.getByTestId('bar-tab-movies').click();
            const added = await starFilm(page, 2);
            const playlistId =
                /\/xtreams\/([^/?]+)/.exec(page.url())?.[1] ?? '';
            await expect
                .poll(() =>
                    page.evaluate(
                        async (id) =>
                            (await window.electron.dbGetFavorites(id)).length,
                        playlistId
                    )
                )
                .toBe(2);
            const tab = page.getByTestId('bar-tab-favorites');
            await tab.hover();
            // Time for the base to answer: nothing on screen tells it.
            await page.waitForTimeout(1_500);
            const list = await holdIpcChannel(app, FAVORITES);
            await tab.click();
            await list.waitUntilHeld();
            await page.waitForTimeout(500);
            await page.screenshot({
                path: testInfo.outputPath('favourites-before-the-base.png'),
            });
            await expect(cover(added)).toBeVisible({ timeout: 2_000 });
            await expect(cover(kept)).toBeVisible();
            await list.release();
            await expect(cover(added)).toHaveCount(1);

            // DEFAUT-FAVORIS-HISTORIQUE-TELECHARGEMENTS-PLACE (24 Dec 2026):
            // back from a sheet, both pages opened again at their top.
            // Thirty films in each, more than the window shows.
            const saved = await page.evaluate(async (id) => {
                const films = await window.electron.dbGetContent(id, 'movie');
                const some = films.slice(0, 30);
                for (const film of some) {
                    await window.electron.dbAddFavorite(film.id, id);
                    await window.electron.dbAddRecentItem(film.id, id);
                }
                return some.length;
            }, playlistId);
            expect(saved).toBe(30);
            await page.getByTestId('bar-tab-movies').click();
            await expect(filmCard(page, 0)).toBeVisible();

            const covers = '.content-card__activation';
            const all = {
                box: 'app-unified-favorites-families',
                title: covers,
            };
            const films = {
                box: 'app-unified-grid-tab .grid-container',
                title: covers,
            };
            const days = {
                box: 'app-unified-history-days',
                title: '.hist-row .hist-title',
            };
            for (const { name, list, open } of [
                {
                    name: 'favoris-tout',
                    list: all,
                    open: () => openGlobalFavorites(page),
                },
                {
                    name: 'favoris-films',
                    list: films,
                    open: () =>
                        page.locator('.fav-pill[data-pill="movie"]').click(),
                },
                {
                    name: 'historique',
                    list: days,
                    open: () => openGlobalRecent(page),
                },
            ]) {
                await open();
                await expect
                    .poll(() =>
                        page.locator(`${list.box} ${list.title}`).count()
                    )
                    .toBeGreaterThanOrEqual(30);
                const left = await openTitleFurtherDown(page, list);
                await expect(sheetStar).toBeVisible({ timeout: 20_000 });
                await back.click();
                const found = await placeOnceBack(page, list, left);
                await page.screenshot({
                    path: testInfo.outputPath(`place-${name}.png`),
                    animations: 'disabled',
                });
                // Soft: each page is read in one run, before as after.
                expect.soft(found, name).toEqual(left);
            }
        } finally {
            await closeElectronApp(app);
        }
    });
});
