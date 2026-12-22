import type { Locator, Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';

// ---------------------------------------------------------------------------
// 4-FILMS-TAB-EN-TETE-SAUTE-F4 (seen on 12 Dec 2026 while proving C123 2):
// Films' sticky header lives inside the scrolling grid, under the bar. The
// grid padded both out of focus scrolling (`scroll-padding-top`), so the
// header's own buttons counted as hidden: Tab from one cover size to the next
// scrolled the grid 421px, and a card focused under the header stopped 9.8px
// behind it. Now the grid pads the bar alone and each card keeps the header's
// height as its own `scroll-margin-top`: the page gives it
// (`--grid-list-card-scroll-margin`, `category-showcase.scss`), the grid's own
// stylesheet applies it (`grid-list.component.scss`) — a page's encapsulated
// selector never reaches the grid's cards.
// ---------------------------------------------------------------------------

const CARDS = ':scope > .grid-list__grid > mat-card';

/** The grid's scroll offset and the sticky header's bottom, in px. */
const place = (grid: Locator) =>
    grid.evaluate((host) => {
        const header = host.querySelector<HTMLElement>(
            '.catalog-showcase-header'
        );
        return {
            scrollTop: host.scrollTop,
            headerBottom: header ? header.getBoundingClientRect().bottom : null,
        };
    });

/**
 * Ten drawn frames, not a guessed time: a focus scroll lands before the next
 * one, a smooth one moves from it — either way, ten frames on it shows.
 */
const tenFrames = (page: Page) =>
    page.evaluate(
        () =>
            new Promise<void>((done) => {
                let left = 10;
                const next = () => {
                    left -= 1;
                    if (left > 0) requestAnimationFrame(next);
                    else done();
                };
                requestAnimationFrame(next);
            })
    );

/**
 * The first card of the 4th row 40px under the header's bottom. Twice: from
 * the top of the page the header is not stuck yet, the first pass sticks it.
 */
const halfHideFourthRow = (grid: Locator) =>
    grid.evaluate((host, selector) => {
        const cards = [...host.querySelectorAll<HTMLElement>(selector)];
        const firstTop = cards[0].getBoundingClientRect().top;
        const columns = cards.filter(
            (card) => Math.abs(card.getBoundingClientRect().top - firstTop) < 1
        ).length;
        const card = cards[3 * columns];
        for (let pass = 0; pass < 2; pass++) {
            const header = host.querySelector<HTMLElement>(
                '.catalog-showcase-header'
            );
            const line = header
                ? header.getBoundingClientRect().bottom
                : host.getBoundingClientRect().top;
            host.scrollTop += card.getBoundingClientRect().top - line + 40;
        }
        return host.scrollTop;
    }, CARDS);

test.describe('Films: the keyboard under the sticky header (4-FILMS-TAB-EN-TETE-SAUTE-F4)', () => {
    test('Tab between cover sizes never scrolls; a focused card stops under the header', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(240_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        try {
            await page.setViewportSize({ width: 1600, height: 900 });
            await addXtreamPortal(page);
            await waitForXtreamWorkspaceReady(page);
            await page.getByTestId('bar-tab-movies').click();
            await expect(page).toHaveURL(/\/vod/);
            const grid = page.locator(
                'app-grid-list.category-content-grid--showcase'
            );
            await expect(grid.locator('mat-card').first()).toBeVisible({
                timeout: 30_000,
            });
            // Enough cards for a 4th row under the header, the page still
            // scrolling past it.
            await expect
                .poll(
                    async () => {
                        await grid.evaluate((host) =>
                            host.scrollTo({ top: host.scrollHeight })
                        );
                        return grid.locator('mat-card').count();
                    },
                    { timeout: 30_000 }
                )
                .toBeGreaterThanOrEqual(150);
            await grid.evaluate((host) => host.scrollTo({ top: 0 }));
            // Medium covers, chosen at the top of the page.
            await page.getByTestId('catalog-size-medium').click();
            await expect
                .poll(() =>
                    page.evaluate(
                        () => document.documentElement.dataset['coverSize']
                    )
                )
                .toBe('medium');

            await test.step('Tab from medium to large: the grid stays put', async () => {
                await page.getByTestId('catalog-size-medium').focus();
                const before = await halfHideFourthRow(grid);
                await page.keyboard.press('Tab');
                await expect(
                    page.getByTestId('catalog-size-large')
                ).toBeFocused();
                // The old padding scrolled 421px here, to the header's place
                // in the page.
                await tenFrames(page);
                // The case's picture, before the verdict: the jump shows on
                // the old code too.
                await page.screenshot({
                    path: test.info().outputPath('apres-tab.png'),
                });
                expect(
                    Math.abs((await place(grid)).scrollTop - before)
                ).toBeLessThanOrEqual(1);
            });

            await test.step('a card cut by the header, focused, stops right under it', async () => {
                await halfHideFourthRow(grid);
                const result = await grid.evaluate((host, selector) => {
                    const header = host.querySelector<HTMLElement>(
                        '.catalog-showcase-header'
                    );
                    const line = header
                        ? header.getBoundingClientRect().bottom
                        : host.getBoundingClientRect().top;
                    const card = [
                        ...host.querySelectorAll<HTMLElement>(selector),
                    ].find(
                        (candidate) =>
                            candidate.getBoundingClientRect().top < line &&
                            candidate.getBoundingClientRect().bottom > line
                    );
                    if (!card) return null;
                    card.focus();
                    return {
                        focused: document.activeElement === card,
                        top: card.getBoundingClientRect().top,
                        headerBottom: header
                            ? header.getBoundingClientRect().bottom
                            : null,
                    };
                }, CARDS);
                expect(result).not.toBeNull();
                const { focused, top, headerBottom } = result as NonNullable<
                    typeof result
                >;
                expect(focused).toBe(true);
                expect(headerBottom).not.toBeNull();
                // Never behind the header (it was 9.8px under it), and not
                // pushed further than its own margin asks.
                expect(top).toBeGreaterThanOrEqual(
                    (headerBottom as number) - 1
                );
                expect(top).toBeLessThanOrEqual((headerBottom as number) + 2);
            });

            await test.step('at the top of the page, Tab scrolls nothing either', async () => {
                await grid.evaluate((host) => host.scrollTo({ top: 0 }));
                await page.getByTestId('catalog-size-medium').focus();
                await page.keyboard.press('Tab');
                await expect(
                    page.getByTestId('catalog-size-large')
                ).toBeFocused();
                await tenFrames(page);
                expect((await place(grid)).scrollTop).toBe(0);
            });
        } finally {
            await closeElectronApp(app);
        }
    });
});
