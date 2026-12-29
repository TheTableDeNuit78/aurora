import type { Locator, Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    openGlobalFavorites,
    resetMockServers,
    restartElectronApp,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';

// ---------------------------------------------------------------------------
// C68 A (Hugo, 18 Nov 2026 at 14:00: « Pour C68, faudrait pour chaque vignette
// la mettre en favori. Faudrait la mettre en bas à gauche de chaque fiche dans
// la série film et direct en haut à droite. »): the old card's star
// (`films.md` § 7, `.favBtn`: 30px, shown on hover, yellow once a favourite),
// on IPTVnator's favourites — bottom left of the Films and Series posters,
// top right of the live tiles. A click toggles it and never opens the title.
// ---------------------------------------------------------------------------

const YELLOW = 'rgb(255, 207, 74)';

async function box(locator: Locator) {
    const found = await locator.boundingBox();
    expect(found).not.toBeNull();
    return found as NonNullable<typeof found>;
}

const opacity = (locator: Locator) =>
    locator.evaluate((element) => getComputedStyle(element).opacity);

/** Idea 122: his lists on Favourites, one film in each. */
const HIS_LISTS = [/^\s*Watch later\s*1\s*$/, /^\s*With friends\s*1\s*$/];

/** Away from every card, so no hover is left on one. */
async function moveAway(page: Page) {
    await page.mouse.move(5, 880);
}

test.describe('The star on each card (C68 A)', () => {
    test('stars a film from its card, bottom left, on « Tout » too (C94 A), then a channel from its tile, top right, opening neither', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(240_000);
        await resetMockServers(request, ['xtream']);
        let app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        try {
            await page.setViewportSize({ width: 1600, height: 900 });
            // Its films are sent « FR - … » and « DE - … »: not the names on
            // their cards.
            await addXtreamPortal(page, {
                username: 'langues',
                password: 'langues',
            });
            await waitForXtreamWorkspaceReady(page);
            await page.getByTestId('bar-tab-movies').click();
            await expect(page).toHaveURL(/\/vod/);

            const grid = page.locator(
                'app-grid-list.category-content-grid--showcase'
            );
            const first = grid.locator('mat-card').first();
            await expect(first).toBeVisible({ timeout: 30_000 });
            const star = first.getByTestId('grid-card-fav');
            // The favourites read, each card has its star, hidden until hovered.
            await expect(star).toHaveAttribute('aria-pressed', 'false', {
                timeout: 20_000,
            });
            await moveAway(page);
            await expect.poll(() => opacity(star)).toBe('0');

            // 30px, 6px from the poster's bottom-left corner.
            const poster = await box(
                first.locator('.card-thumbnail-container')
            );
            const starBox = await box(star);
            expect(Math.round(starBox.width)).toBe(30);
            expect(Math.round(starBox.height)).toBe(30);
            expect(Math.abs(starBox.x - poster.x - 6)).toBeLessThanOrEqual(1);
            expect(
                Math.abs(
                    poster.y + poster.height - (starBox.y + starBox.height) - 6
                )
            ).toBeLessThanOrEqual(1.5);

            // Hover shows it; a click stars the film and stays on Films.
            await first.hover();
            await expect.poll(() => opacity(star)).toBe('1');
            // It lifts with the poster, as the language across from it: still
            // 6px from the corner of the poster that rose 4px.
            await expect
                .poll(async () => {
                    const lifted = await box(
                        first.locator('.card-thumbnail-container')
                    );
                    const shown = await box(star);
                    return Math.round(
                        lifted.y + lifted.height - (shown.y + shown.height)
                    );
                })
                .toBe(6);
            const url = page.url();
            const title = (
                (await first.locator('.title').textContent()) ?? ''
            ).trim();
            expect(title).not.toBe('');
            await star.click();
            await expect(star).toHaveAttribute('aria-pressed', 'true');
            await page.waitForTimeout(600);
            expect(page.url()).toBe(url);
            await expect(
                page.locator('[data-testid="vod-watched-toggle"]')
            ).toHaveCount(0);

            // A favourite stays lit, yellow, with no hover.
            await moveAway(page);
            await expect.poll(() => opacity(star)).toBe('1');
            expect(
                await star.evaluate(
                    (element) => getComputedStyle(element).color
                )
            ).toBe(YELLOW);

            // Series has its stars too; back on Films, the film is still starred.
            await page.getByTestId('bar-tab-series').click();
            await expect(page).toHaveURL(/\/series/);
            const series = page
                .locator(
                    'app-grid-list.category-content-grid--showcase mat-card'
                )
                .first();
            await expect(series).toBeVisible({ timeout: 30_000 });
            await expect(series.getByTestId('grid-card-fav')).toHaveAttribute(
                'aria-pressed',
                'false',
                { timeout: 20_000 }
            );

            await page.getByTestId('bar-tab-movies').click();
            await expect(page).toHaveURL(/\/vod/);
            const again = grid
                .locator('mat-card')
                .filter({
                    has: page.locator('.title', { hasText: title }),
                })
                .first();
            await expect(again).toBeVisible({ timeout: 30_000 });
            await expect(again.getByTestId('grid-card-fav')).toHaveAttribute(
                'aria-pressed',
                'true',
                { timeout: 20_000 }
            );
            // One star lit: the one clicked.
            await expect(
                grid.locator('[data-test-id="grid-card-fav"].is-on')
            ).toHaveCount(1);

            // Idea 122 (Hugo, 22 Dec 2026: « un bouton marque-page sur
            // l'affiche et la fiche »): his own lists; a title needs no star.
            let listed = '';
            await test.step('the bookmark beside the star puts another film in « Watch later », then in a list he makes', async () => {
                const card = grid
                    .locator('mat-card')
                    .filter({
                        hasNot: page.locator(
                            '[data-test-id="grid-card-fav"].is-on'
                        ),
                    })
                    .first();
                listed = (
                    (await card.locator('.title').textContent()) ?? ''
                ).trim();
                expect(listed).not.toBe('');
                const cardStar = card.getByTestId('grid-card-fav');
                const mark = card.getByTestId('grid-card-list');
                await card.hover();
                await expect.poll(() => opacity(cardStar)).toBe('1');
                await page.screenshot({
                    path: test.info().outputPath('affiche-marque-page.png'),
                });

                // Hidden without a hover; as big as the star, 6px after it.
                await moveAway(page);
                await expect.poll(() => opacity(mark)).toBe('0');
                await expect
                    .poll(async () => {
                        const starAt = await box(cardStar);
                        const markAt = await box(mark);
                        return [
                            markAt.x - starAt.x,
                            markAt.y - starAt.y,
                            markAt.width,
                            markAt.height,
                        ].map(Math.round);
                    })
                    .toEqual([36, 0, 30, 30]);

                // One click: in « Watch later », said, the page unmoved.
                await card.hover();
                await expect.poll(() => opacity(mark)).toBe('1');
                await expect(mark).toHaveAttribute('aria-pressed', 'false');
                const here = page.url();
                await mark.click();
                await expect(mark).toHaveAttribute('aria-pressed', 'true');
                const told = page.locator('mat-snack-bar-container');
                await expect(told).toContainText('Added to “Watch later”');
                expect(page.url()).toBe(here);

                // « Change »: a box per list, and a new one.
                await told.getByRole('button', { name: 'Change' }).click();
                const rows = page.getByTestId('title-list-choice');
                await expect(rows).toHaveCount(1);
                await expect(rows.first().getByRole('checkbox')).toBeChecked();
                await page
                    .getByTestId('title-list-new-name')
                    .fill('With friends');
                await page.getByTestId('title-list-create').click();
                await expect(rows).toHaveCount(2);
                await expect(rows.last()).toContainText('With friends');
                await expect(rows.last().getByRole('checkbox')).toBeChecked();
                await page.screenshot({
                    path: test.info().outputPath('listes-choix.png'),
                });
                // 5-LISTES-NOM-BRUT-DANS-LA-FENETRE-F8: about the film as its
                // card names it.
                await expect(page.locator('.app-dialog__subtitle')).toHaveText(
                    listed
                );
                await page.getByTestId('title-list-done').click();
                await expect(rows).toHaveCount(0);

                // Lit with no hover, as a star is.
                await moveAway(page);
                await expect.poll(() => opacity(mark)).toBe('1');
            });

            // C94 A (Hugo, 20 Nov 2026 at 03:33): on Favourites' « Tout », a cover's
            // star sits bottom left of its poster too, as on Films and Series — it
            // stood top right.
            await test.step('on « Tout », the cover of that film has its star bottom left', async () => {
                await openGlobalFavorites(page);
                const cover = page
                    .locator('app-content-card.content-card--aurora')
                    .first();
                await expect(cover).toBeVisible({ timeout: 30_000 });
                const poster = cover.locator('.thumbnail-wrapper');
                const star = cover.locator('.content-card__fav');
                await moveAway(page);
                await page.screenshot({
                    path: test.info().outputPath('favoris-tout-etoile.png'),
                });

                // 30px, 6px from the poster's bottom-left corner, as on Films.
                const posterBox = await box(poster);
                const starBox = await box(star);
                expect(Math.round(starBox.width)).toBe(30);
                expect(Math.round(starBox.height)).toBe(30);
                expect(
                    Math.abs(starBox.x - posterBox.x - 6)
                ).toBeLessThanOrEqual(1);
                expect(
                    Math.abs(
                        posterBox.y +
                            posterBox.height -
                            (starBox.y + starBox.height) -
                            6
                    )
                ).toBeLessThanOrEqual(1.5);
                // The star itself is the yellow one, on its dark square.
                expect(
                    await star
                        .locator('mat-icon')
                        .evaluate((element) => getComputedStyle(element).color)
                ).toBe(YELLOW);

                // It lifts with the poster: still 6px from the corner that rose.
                await cover.hover();
                await expect
                    .poll(async () => {
                        const lifted = await box(poster);
                        const shown = await box(star);
                        return Math.round(
                            lifted.y + lifted.height - (shown.y + shown.height)
                        );
                    })
                    .toBe(6);
                await page.screenshot({
                    path: test
                        .info()
                        .outputPath('favoris-tout-etoile-survol.png'),
                });
            });

            await test.step('his lists stand to the left of his favourites; one opened shows its film, still there after its sheet', async () => {
                await moveAway(page);
                const lists = page.getByTestId('title-list');
                await expect(lists).toHaveText(HIS_LISTS);
                const pills = await box(page.locator('.fav-pills'));
                const list = await box(lists.first());
                const cover = await box(
                    page
                        .locator('app-content-card.content-card--aurora')
                        .first()
                );
                expect(Math.abs(list.x - pills.x)).toBeLessThanOrEqual(1);
                expect(list.y).toBeGreaterThan(pills.y + pills.height);
                expect(cover.x).toBeGreaterThan(list.x + list.width);

                await lists.last().click();
                const view = page.getByTestId('title-list-view');
                await expect(
                    view.getByRole('heading', { level: 2 })
                ).toHaveText('With friends');
                const film = view.locator('app-content-card');
                await expect(film).toHaveCount(1);
                await expect(film).toContainText(listed);
                // A list is open: no pill is lit.
                await expect(page.locator('.fav-pill--on')).toHaveCount(0);
                await moveAway(page);
                await page.screenshot({
                    path: test.info().outputPath('favoris-liste.png'),
                });
                // Its count and its « ⋮ » on its name's line, not 4px over it.
                const middle = async (locator: Locator) => {
                    const { y, height } = await box(locator);
                    return y + height / 2;
                };
                const name = await middle(
                    view.getByRole('heading', { level: 2 })
                );
                for (const beside of [
                    view.locator('.fav-family__count'),
                    view.getByTestId('title-list-more'),
                ])
                    expect(
                        Math.abs((await middle(beside)) - name)
                    ).toBeLessThanOrEqual(2);

                await film.locator('.content-card__activation').click();
                await expect(
                    page.locator('[data-testid="vod-favorite-toggle"]:visible')
                ).toBeVisible({ timeout: 20_000 });
                await moveAway(page);
                await page.screenshot({
                    path: test.info().outputPath('fiche-liste.png'),
                });
                await expect(
                    page.locator('[data-testid="vod-lists"]:visible')
                ).toHaveAttribute('aria-pressed', 'true');

                await page.getByTestId('workspace-header-back').click();
                await expect(film).toBeVisible();
                await expect(film).toContainText(listed);
            });

            await test.step('a channel from its tile, top right, without playing it', async () => {
                await page.getByTestId('bar-tab-live').click();
                await expect(page).toHaveURL(/\/live/);

                const tile = page
                    .locator('app-grid-list.live-all-items-grid mat-card')
                    .first();
                await expect(tile).toBeVisible({ timeout: 30_000 });
                const star = tile.getByTestId('grid-card-fav');
                await expect(star).toHaveAttribute('aria-pressed', 'false', {
                    timeout: 20_000,
                });

                // On the tile itself, 8px from its top-right corner, no plate.
                // Both boxes from one frame: Direct arrives sliding 6px in 220ms
                // (`live-stream-layout.component.scss:17-26`), and two
                // boundingBox() calls could straddle that slide (1.7px apart in
                // the common e2e of 26 Nov 2026 at 05:37).
                const { tileBox, starBox } = await tile.evaluate((element) => {
                    const rect = (node: Element) => {
                        const { x, y, width, height } =
                            node.getBoundingClientRect();
                        return { x, y, width, height };
                    };
                    const starElement = element.querySelector(
                        '[data-test-id="grid-card-fav"]'
                    );
                    if (!starElement) throw new Error('No star on the tile');
                    return {
                        tileBox: rect(element),
                        starBox: rect(starElement),
                    };
                });
                expect(Math.round(starBox.width)).toBe(30);
                expect(Math.abs(starBox.y - tileBox.y - 8)).toBeLessThanOrEqual(
                    1
                );
                expect(
                    Math.abs(
                        tileBox.x +
                            tileBox.width -
                            (starBox.x + starBox.width) -
                            8
                    )
                ).toBeLessThanOrEqual(1);
                expect(
                    await star.evaluate(
                        (element) => getComputedStyle(element).backgroundColor
                    )
                ).toBe('rgba(0, 0, 0, 0)');

                await tile.hover();
                await expect.poll(() => opacity(star)).toBe('1');
                const url = page.url();
                await star.click();
                await expect(star).toHaveAttribute('aria-pressed', 'true');
                await page.waitForTimeout(600);
                expect(page.url()).toBe(url);
                await moveAway(page);
                await expect.poll(() => opacity(star)).toBe('1');
                expect(
                    await star.evaluate(
                        (element) => getComputedStyle(element).color
                    )
                ).toBe(YELLOW);
            });

            // 5-ETOILE-CLIC-PERDU-SI-PAGE-REFERMEE-F2: what a click leaves
            // when Aurora closes before the base answered it.
            await test.step('a star clicked as Aurora closes is written at the next start', async () => {
                const saved = (open: Page) =>
                    open.evaluate(async () =>
                        (await window.electron.dbGetAllGlobalFavorites()).map(
                            (row) => ({
                                playlistId: row.playlist_id,
                                type: row.type,
                                xtreamId: row.xtream_id,
                            })
                        )
                    );
                const before = await saved(page);
                const film = before.find((row) => row.type === 'movie');
                expect(film).toBeDefined();
                expect(before).toHaveLength(2);
                await page.evaluate(
                    (clicked) =>
                        localStorage.setItem(
                            'xtream-clicked-stars',
                            JSON.stringify({
                                [`${clicked.playlistId}:${clicked.type}:${clicked.xtreamId}`]:
                                    clicked,
                            })
                        ),
                    { ...film, starred: false, at: Date.now() }
                );
                app = await restartElectronApp(app, dataDir);
                await expect
                    .poll(() => saved(app.mainWindow), { timeout: 30_000 })
                    .toEqual(before.filter((row) => row.type === 'live'));
                await expect
                    .poll(() =>
                        app.mainWindow.evaluate(() =>
                            localStorage.getItem('xtream-clicked-stars')
                        )
                    )
                    .toBeNull();
            });

            await test.step('his lists are there at the next start', async () => {
                await openGlobalFavorites(app.mainWindow);
                await expect(
                    app.mainWindow.getByTestId('title-list')
                ).toHaveText(HIS_LISTS);
            });
        } finally {
            await closeElectronApp(app);
        }
    });
});
