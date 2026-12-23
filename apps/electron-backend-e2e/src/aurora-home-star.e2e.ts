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
// 4-7 (C121 2, Hugo 24 Nov 2026: « 2, C » to « Sur l'affiche : a le menu ⋮ ;
// b l'étoile de 30 px (l'ancienne) ; c les deux »): the home posters get the
// old app's star (`.cardFav`), where Films' cards wear it (bottom left, C68 A),
// and the ⋮ of Continue watching stays. The star is a real button beside the
// card's link, never inside it: a click adds the title to the favourites
// without opening its sheet, and Tab reaches it (the old one showed on focus).
// The `nouveau` account dates its 6 films and 6 series these last hours; one
// film is started so that Continue watching has a card.
// ---------------------------------------------------------------------------

const FILMS = 'dashboard-xtream-recently-added-rail';
const FAVORITES = 'dashboard-favorite-vod-rail';
const RESUME = 'dashboard-continue-watching-rail';

test.describe('Aurora home: the old star on the posters, the ⋮ kept', () => {
    test('shows the star bottom left on hover and focus, and toggles the favourite without opening the sheet', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(240_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        const cards = (rail: string) =>
            page.getByTestId(rail).getByTestId(`${rail}-card`);
        const card = (rail: string, name: string) =>
            cards(rail).filter({
                has: page.locator('.rail__card-title', { hasText: name }),
            });
        const star = (rail: string, name: string) =>
            card(rail, name).getByTestId('rail-card-fav');
        const opacity = (rail: string, name: string) =>
            star(rail, name).evaluate((el) => getComputedStyle(el).opacity);
        try {
            await page.setViewportSize({ width: 1600, height: 900 });
            await addXtreamPortal(page, {
                username: 'nouveau',
                password: 'nouveau',
            });
            await waitForXtreamWorkspaceReady(page);
            const playlistId = xtreamPlaylistIdFromUrl(page.url());
            if (!playlistId)
                throw new Error('Xtream playlist route is missing');

            // One film started: Continue watching gets its card and its ⋮.
            const started = await page.evaluate(async (id) => {
                const [film] = await window.electron.dbGetContent(id, 'movie');
                if (!film) throw new Error('No film on the nouveau account');
                await window.electron.dbAddRecentItem(film.id, id);
                await window.electron.dbSavePlaybackPosition(id, {
                    contentXtreamId: film.xtream_id,
                    contentType: 'vod',
                    positionSeconds: 1200,
                    durationSeconds: 7200,
                });
                return film.title;
            }, playlistId);

            await goToDashboard(page);
            // The suite runs in English (e2e-english-ui.preload.cjs).
            await expect(cards(FILMS)).toHaveCount(6, { timeout: 30_000 });
            await expect(cards(RESUME)).toHaveCount(1, { timeout: 30_000 });
            const titles = await cards(FILMS)
                .locator('.rail__card-title')
                .allTextContents();
            const [name, other, third, fourth, newest] = titles
                .map((title) => title.trim())
                .filter((title) => title !== started);
            if (!name || !other || !third || !fourth || !newest)
                throw new Error('Five new films are missing');
            const target = card(FILMS, name);
            const art = target.locator('.rail__art');

            // Hovered, the poster grows by 5%: the capture is taken before
            // the verdict, so the old code leaves its « before » too.
            await target.hover();
            await expect
                .poll(() =>
                    art.evaluate((el) => getComputedStyle(el).transform)
                )
                .toMatch(/^matrix\(1\.05,/);
            await page.waitForTimeout(300);
            await page.getByTestId(FILMS).screenshot({
                path: test.info().outputPath('accueil-etoile-survol.png'),
            });

            // The star: a button beside the link, empty, named, shown.
            const button = star(FILMS, name);
            await expect(button).toHaveCount(1);
            await expect(
                target.locator(
                    '.rail__card-link [data-test-id="rail-card-fav"]'
                )
            ).toHaveCount(0);
            await expect(button).toHaveAttribute('aria-pressed', 'false');
            await expect(button).toHaveAccessibleName('Add to favorites');
            await expect.poll(() => opacity(FILMS, name)).toBe('1');
            // The other cards keep theirs hidden until hovered.
            await expect.poll(() => opacity(FILMS, other)).toBe('0');

            // Bottom left of the poster, 6 px in (and its 1 px edge), both
            // grown by 5%: never further than 9 px from the corner.
            await page.waitForTimeout(300);
            const [starBox, artBox] = await Promise.all([
                button.boundingBox(),
                art.boundingBox(),
            ]);
            if (!starBox || !artBox) throw new Error('No star or poster box');
            const left = starBox.x - artBox.x;
            const bottom =
                artBox.y + artBox.height - (starBox.y + starBox.height);
            expect(left).toBeGreaterThanOrEqual(5);
            expect(left).toBeLessThanOrEqual(9);
            expect(bottom).toBeGreaterThanOrEqual(5);
            expect(bottom).toBeLessThanOrEqual(9);
            expect(Math.round(starBox.width)).toBeGreaterThanOrEqual(30);
            expect(Math.round(starBox.width)).toBeLessThanOrEqual(32);

            // A click adds the film to the favourites and opens nothing.
            const url = page.url();
            await button.click();
            await expect(button).toHaveAttribute('aria-pressed', 'true');
            await expect(button).toHaveAccessibleName('Remove from favorites');
            await expect(card(FAVORITES, name)).toHaveCount(1, {
                timeout: 20_000,
            });
            expect(page.url()).toBe(url);
            await page.getByTestId(FILMS).screenshot({
                path: test.info().outputPath('accueil-etoile-favori.png'),
            });
            // Left alone, the star of a favourite stays, yellow.
            await card(FILMS, other).hover();
            await expect.poll(() => opacity(FILMS, name)).toBe('1');
            await expect
                .poll(() => button.evaluate((el) => getComputedStyle(el).color))
                .toBe('rgb(255, 207, 74)');
            await expect(star(FAVORITES, name)).toHaveAttribute(
                'aria-pressed',
                'true'
            );

            // 5-ACCUEIL-RANGEE-DEBUT-1RE-IMAGE-F7: a favourite added comes
            // first. Its row, left at its end, shows it there from the first
            // image: it used to come in out of sight for two images, then the
            // row jumped. And the row stays at its start: it snaps to its
            // cards, never to the one that was first.
            const addFavorite = async (film: string) => {
                await card(FILMS, film).hover();
                await star(FILMS, film).click();
                await expect(card(FAVORITES, film)).toHaveCount(1, {
                    timeout: 20_000,
                });
            };
            await addFavorite(third);
            await addFavorite(fourth);
            const row = page.getByTestId(`${FAVORITES}-track`);
            const scrolled = () => row.evaluate((track) => track.scrollLeft);
            const setRowWidth = (width: string) =>
                page.getByTestId(FAVORITES).evaluate((rail, value) => {
                    rail.style.width = value;
                }, width);
            await setRowWidth('260px');
            await row.evaluate((track) => {
                track.scrollLeft = track.scrollWidth;
            });
            await expect.poll(scrolled).toBeGreaterThan(100);
            // Where a new card is in each image painted, from its first one.
            await row.evaluate((track) => {
                const places: number[] = [];
                const painted = new IntersectionObserver(
                    (entries) =>
                        entries.forEach(({ boundingClientRect, rootBounds }) =>
                            places.push(
                                boundingClientRect.left -
                                    (rootBounds?.left ?? Infinity)
                            )
                        ),
                    { root: track }
                );
                new MutationObserver((records) =>
                    records.forEach(({ addedNodes }) =>
                        addedNodes.forEach((node) => {
                            if (node instanceof Element) painted.observe(node);
                        })
                    )
                ).observe(track, { childList: true });
                Object.assign(window, { newCardPlaces: places });
            });
            const newCardPlaces = () =>
                page.evaluate(
                    () =>
                        (window as unknown as { newCardPlaces: number[] })
                            .newCardPlaces
                );
            // eslint-disable-next-line playwright/no-wait-for-timeout -- favourites are dated to the second: this one has its own
            await page.waitForTimeout(1_100);
            await addFavorite(newest);
            await expect(cards(FAVORITES).first()).toContainText(newest);
            await expect
                .poll(async () => (await newCardPlaces()).length)
                .toBeGreaterThan(0);
            expect(Math.min(...(await newCardPlaces()))).toBeGreaterThanOrEqual(
                0
            );
            // eslint-disable-next-line playwright/no-wait-for-timeout -- proves that nothing happens: there is nothing to wait for
            await page.waitForTimeout(300);
            // read once: the 300 ms are over, the row must not have moved
            expect(await scrolled()).toBe(0);
            await setRowWidth('');

            // Continue watching keeps its ⋮ and gets no star.
            const resume = cards(RESUME).first();
            await expect(
                resume.getByTestId(`${RESUME}-card-actions`)
            ).toHaveCount(1);
            await expect(resume.getByTestId('rail-card-fav')).toHaveCount(0);

            // Tab reaches the star from the card's link, and it shows then.
            await page.mouse.move(0, 0);
            await card(FILMS, other).getByTestId(`${FILMS}-card-link`).focus();
            await page.keyboard.press('Tab');
            await expect(star(FILMS, other)).toBeFocused();
            await expect.poll(() => opacity(FILMS, other)).toBe('1');

            // Removed from the Favourites row, the card leaves it, and the
            // star of the new films' row goes out.
            await card(FAVORITES, name).hover();
            await star(FAVORITES, name).click();
            await expect(card(FAVORITES, name)).toHaveCount(0, {
                timeout: 20_000,
            });
            await expect(button).toHaveAttribute('aria-pressed', 'false');
            expect(page.url()).toBe(url);
        } finally {
            await closeElectronApp(app);
        }
    });
});
