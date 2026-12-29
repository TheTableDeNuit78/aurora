import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import { openAccountByTitle } from './support/open-active-account';

// ---------------------------------------------------------------------------
// No « Masquer les vus » any more (Hugo, 29 Nov 2026 at 03:05: « Les trucs,
// masquer les vues, je ne veux plus les voir, que ce soit dans séries, films
// ou autre. »). C109 1 had given Films and Series the old toolbar's button;
// a finished title now stays in its list, its « Vu » badge says it, and a
// choice saved before the button left hides nothing.
// Before: `aurora-catalog-hide-watched.e2e.ts`.
// ---------------------------------------------------------------------------

/** Where C109 1 kept each screen's choice: read no more, erased at start. */
const OLD_CHOICE = 'aurora-catalog-hide-watched-';

test.describe('Aurora: no « Masquer les vus » in Films and Series', () => {
    test('keeps the finished films in their list, whatever was saved before, and the series one of whose episodes is finished, with no button', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(300_000);
        await resetMockServers(request, ['xtream']);
        let app = await launchElectronApp(dataDir);
        let page = app.mainWindow;
        const cards = () =>
            page.locator(
                'app-grid-list.category-content-grid--showcase mat-card'
            );
        const button = () => page.getByTestId('catalog-hide-watched');
        const titles = () =>
            cards().evaluateAll((shown) =>
                shown.map((card) => card.getAttribute('title') ?? '')
            );
        const mark = async (as: 'watched' | 'unwatched', index = 0) => {
            await expect(
                page.locator('.mat-mdc-menu-panel [data-test-id]')
            ).toHaveCount(0);
            await cards().nth(index).click({ button: 'right' });
            await expect(
                page.getByTestId('catalog-card-watched')
            ).toContainText(`Mark as ${as}`);
            await page.getByTestId('catalog-card-watched').click();
        };
        try {
            await page.setViewportSize({ width: 1600, height: 900 });
            await addXtreamPortal(page, {
                username: 'casse',
                password: 'casse',
            });
            await waitForXtreamWorkspaceReady(page);
            await page.getByTestId('bar-tab-movies').click();
            await expect(cards()).toHaveCount(4, { timeout: 30_000 });
            const names = await titles();
            expect(new Set(names).size).toBe(4);
            // The toolbar is drawn — its cover sizes —, with no « Hide
            // watched ».
            await expect(page.getByTestId('catalog-size-toggle')).toBeVisible();
            await expect(button()).toHaveCount(0);

            // Two films finished: they stay where they were, their badge
            // says it, and the count is the same.
            await mark('watched', 0);
            await expect(
                cards().nth(0).getByTestId('grid-card-seen')
            ).toBeVisible();
            await mark('watched', 1);
            await expect(
                cards().nth(1).getByTestId('grid-card-seen')
            ).toBeVisible();
            await expect(cards()).toHaveCount(4);
            expect(await titles()).toEqual(names);
            await expect(button()).toHaveCount(0);
            await expect(
                page.getByTestId('catalog-result-count')
            ).toContainText('4');
            await page.mouse.move(0, 0);
            await page.screenshot({
                path: test.info().outputPath('films-vus-restent.png'),
            });

            // A choice saved while the button was there hides nothing after
            // a new start, and leaves the profile then (C348 a).
            await page.evaluate((prefix) => {
                localStorage.setItem(prefix + 'vod', '1');
                localStorage.setItem(prefix + 'series', '1');
            }, OLD_CHOICE);
            await closeElectronApp(app);
            app = await launchElectronApp(dataDir);
            page = app.mainWindow;
            await page.setViewportSize({ width: 1600, height: 900 });
            await openAccountByTitle(page, 'Mock Xtream Portal');
            await page.getByTestId('bar-tab-movies').click();
            await expect(cards()).toHaveCount(4, { timeout: 30_000 });
            expect(await titles()).toEqual(names);
            await expect(button()).toHaveCount(0);
            expect(
                await page.evaluate(
                    (prefix) => [
                        localStorage.getItem(prefix + 'vod'),
                        localStorage.getItem(prefix + 'series'),
                    ],
                    OLD_CHOICE
                )
            ).toEqual([null, null]);

            // A status without any film keeps its toolbar where the list's
            // was: inside the window (its count ran to the right edge, cut
            // there), beside the page's scrollbar (16px), which the
            // categories column needs with films or without. The bar's
            // gutter, 4.2 % of the window, as in the grid.
            const countEnd = async () => {
                const box = await page
                    .getByTestId('catalog-result-count')
                    .boundingBox();
                return Math.round((box?.x ?? 0) + (box?.width ?? 0));
            };
            const gutter = Math.round(1600 - 16 - 1600 * 0.042);
            await expect.poll(countEnd).toBe(gutter);
            const list = page.getByTestId('catalog-watch-select');
            await list.selectOption('in-progress');
            await expect(list).toHaveClass(/is-on/);
            await expect(page.locator('.watch-filter-state')).toBeVisible();
            expect(await countEnd()).toBe(gutter);
            await page.screenshot({
                path: test.info().outputPath('films-statut-vide.png'),
            });
            await page
                .getByRole('button', {
                    name: 'Clear watch status',
                    exact: true,
                })
                .click();
            await expect(cards()).toHaveCount(4);

            // Unmarked, their badge leaves.
            for (const index of [0, 1]) {
                await mark('unwatched', index);
                await expect(
                    cards().nth(index).getByTestId('grid-card-seen')
                ).toHaveCount(0);
            }
            await expect(cards()).toHaveCount(4);
            await expect(button()).toHaveCount(0);

            // Series, on an account of a few: one episode finished.
            await addXtreamPortal(page, {
                name: 'Series account',
                username: 'minimal',
                password: 'minimal',
            });
            await waitForXtreamWorkspaceReady(page);
            // A grid can stay on screen a moment after a change (the e2e of
            // 30 Nov 2026 read the films' titles as the series'): wait for
            // this account's own films, then for its series' cards, which are
            // other titles each time.
            await page.getByTestId('bar-tab-movies').click();
            await expect
                .poll(
                    async () => {
                        const now = await titles();
                        return (
                            now.length > 1 && now.join('|') !== names.join('|')
                        );
                    },
                    { timeout: 30_000 }
                )
                .toBe(true);
            const before = await titles();
            await page.getByTestId('bar-tab-series').click();
            await expect
                .poll(
                    async () => {
                        const now = await titles();
                        return (
                            now.length > 1 && now.join('|') !== before.join('|')
                        );
                    },
                    { timeout: 30_000 }
                )
                .toBe(true);
            const total = await cards().count();
            expect(total).toBeGreaterThan(1);
            const seriesNames = await titles();
            await expect(page.getByTestId('catalog-size-toggle')).toBeVisible();
            await expect(button()).toHaveCount(0);

            // One episode of the three, from the series' page.
            const name = seriesNames[0];
            expect(name).not.toBe('');
            await cards().first().click();
            const episodes = page.locator(
                '[data-testid="episode-watched-toggle"]'
            );
            await expect(episodes.first()).toBeVisible({ timeout: 30_000 });
            expect(await episodes.count()).toBe(3);
            await episodes.first().click();
            await expect(episodes.first()).toHaveAttribute(
                'aria-pressed',
                'true'
            );
            await page.goBack();

            // The series stays where it was, and nothing offers to hide it.
            await expect(cards()).toHaveCount(total, { timeout: 30_000 });
            await expect.poll(titles).toEqual(seriesNames);
            await expect(button()).toHaveCount(0);
            await expect(
                page.getByTestId('catalog-result-count')
            ).toContainText(String(total));
            await page.mouse.move(0, 0);
            await page.screenshot({
                path: test.info().outputPath('series-vues-restent.png'),
            });
        } finally {
            await closeElectronApp(app);
        }
    });
});
