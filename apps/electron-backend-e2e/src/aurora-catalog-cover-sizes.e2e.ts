import type { Locator, Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    openSettings,
    openSettingsSection,
    resetMockServers,
    saveSettings,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';

// ---------------------------------------------------------------------------
// C61 2 B (Hugo, 18 Nov 2026 at 12:55: « C61 1 B /2 B /3 A »): the old
// toolbar's four cover sizes (`films.md` § 1, § 2.2 point 6, § 5.4) — a pill
// 2px inside, 25px buttons each drawing a little cover (8 × 5 to 16 × 11),
// hidden in the list view. It sets IPTVnator's cover-size setting, the one
// Settings shows, with the old « très petites » (112px cards) added.
// ---------------------------------------------------------------------------

async function box(locator: Locator) {
    const found = await locator.boundingBox();
    expect(found).not.toBeNull();
    return found as NonNullable<typeof found>;
}

const railWidth = (page: Page) =>
    page.evaluate(() =>
        getComputedStyle(document.documentElement)
            .getPropertyValue('--cover-rail-width')
            .trim()
    );

/**
 * C123 2: the title at the top — the first card whose bottom passes under
 * the bar and the header (the grid's `scroll-padding-top` and the cards'
 * `scroll-margin-top`, where focus scrolling stops a card) —; the kept
 * card: in that card's row (fewer columns move it along its row), its top
 * on that line (±2px), wholly in sight under the
 * sticky header; and whether that line is the header's real bottom (a fixed
 * 72px left the top row's first pixels under a header grown a row).
 */
const titleAtTop = (grid: Locator, kept: string | undefined) =>
    grid.evaluate((host, keptKey) => {
        const cards = [
            ...host.querySelectorAll<HTMLElement>(
                ':scope > .grid-list__grid > mat-card'
            ),
        ];
        // The bar (the grid's padding), then the header (each card's margin,
        // 4-FILMS-TAB-EN-TETE-SAUTE-F4).
        const margin = cards[0]
            ? Number.parseFloat(getComputedStyle(cards[0]).scrollMarginTop) || 0
            : 0;
        const line =
            host.getBoundingClientRect().top +
            host.clientTop +
            (Number.parseFloat(getComputedStyle(host).scrollPaddingTop) || 0) +
            margin;
        const first = cards.find(
            (candidate) => candidate.getBoundingClientRect().bottom > line + 1
        );
        const card = cards.find(
            (candidate) => candidate.dataset['catalogFocusKey'] === keptKey
        );
        const header = host
            .querySelector('.catalog-showcase-header')
            ?.getBoundingClientRect();
        const top = card?.getBoundingClientRect().top ?? Number.NaN;
        const firstTop = first?.getBoundingClientRect().top ?? Number.NaN;
        return {
            key: first?.dataset['catalogFocusKey'] ?? null,
            inTopRow: Math.abs(top - firstTop) < 8,
            onLine: Math.abs(top - line) <= 2,
            inSight: !header || top >= header.bottom - 1,
            lineUnderHeader: !header || Math.abs(line - header.bottom) <= 1,
        };
    }, kept);

const frames = (page: Page) =>
    page.evaluate(
        () =>
            new Promise<void>((done) =>
                requestAnimationFrame(() => requestAnimationFrame(() => done()))
            )
    );

const coverSizeOnPage = (page: Page) =>
    page.evaluate(() => document.documentElement.dataset['coverSize']);

/**
 * Films at 1600 × 900 with medium covers and 150 cards: 50 first, 50 more
 * near the end, so the smallest covers still scroll far enough to bring the
 * title back.
 */
async function openFilmsWith150Cards(page: Page): Promise<Locator> {
    await page.setViewportSize({ width: 1600, height: 900 });
    await addXtreamPortal(page);
    await waitForXtreamWorkspaceReady(page);
    await page.getByTestId('bar-tab-movies').click();
    await expect(page).toHaveURL(/\/vod/);
    const grid = page.locator('app-grid-list.category-content-grid--showcase');
    await expect(grid.locator('mat-card').first()).toBeVisible({
        timeout: 30_000,
    });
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
    await expect(page.getByTestId('catalog-size-medium')).toHaveAttribute(
        'aria-pressed',
        'true'
    );
    return grid;
}

/**
 * The first card of the 4th row, 40px of it hidden under the header, its
 * title still the one at the top: its key and the row's columns. With
 * `untilScrollEnd`, once that scroll has ended — where the page notes the
 * title at its top (4-12-RETOUR-REGLAGES-F4) —, or 5s without it.
 */
const halfHideFourthRow = (grid: Locator, untilScrollEnd = false) =>
    grid.evaluate((host, waitForEnd) => {
        // The bar (the grid's padding), then the header (each card's margin,
        // 4-FILMS-TAB-EN-TETE-SAUTE-F4).
        const first = host.querySelector<HTMLElement>(
            ':scope > .grid-list__grid > mat-card'
        );
        const line =
            host.getBoundingClientRect().top +
            host.clientTop +
            (Number.parseFloat(getComputedStyle(host).scrollPaddingTop) || 0) +
            (first
                ? Number.parseFloat(getComputedStyle(first).scrollMarginTop) ||
                  0
                : 0);
        const cards = [
            ...host.querySelectorAll<HTMLElement>(
                ':scope > .grid-list__grid > mat-card'
            ),
        ];
        const firstTop = cards[0].getBoundingClientRect().top;
        const columns = cards.filter(
            (card) => Math.abs(card.getBoundingClientRect().top - firstTop) < 1
        ).length;
        const card = cards[3 * columns];
        const key = card.dataset['catalogFocusKey'];
        return new Promise<{
            key: string | undefined;
            columns: number;
            scrollEnded: boolean;
        }>((done) => {
            if (waitForEnd) {
                host.addEventListener(
                    'scrollend',
                    () => done({ key, columns, scrollEnded: true }),
                    { once: true }
                );
                setTimeout(
                    () => done({ key, columns, scrollEnded: false }),
                    5_000
                );
            }
            host.scrollTop += card.getBoundingClientRect().top - line + 40;
            if (!waitForEnd) done({ key, columns, scrollEnded: false });
        });
    }, untilScrollEnd);

/**
 * A click where the button is drawn, as a hand does. Playwright's click()
 * first scrolls its target into view, and a button of the sticky header lay
 * under the grid's scroll-padding: that scroll moved the grid 421px before
 * the click ever came (4-12, 12 Dec 2026), never what the mouse does. The
 * padding is the bar's alone since (4-FILMS-TAB-EN-TETE-SAUTE-F4), the hand's
 * click stays the honest one.
 */
async function clickWhereDrawn(page: Page, target: Locator) {
    const { x, y, width, height } = await box(target);
    const point = { x: x + width / 2, y: y + height / 2 };
    expect(
        await target.evaluate(
            (element, at) =>
                element.contains(document.elementFromPoint(at.x, at.y)),
            point
        )
    ).toBe(true);
    await page.mouse.click(point.x, point.y);
}

test.describe('The cover sizes of Films and Series (C61 2 B)', () => {
    test('sizes the Films covers from the toolbar, Settings showing the same size', async ({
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
            const firstCard = grid.locator('mat-card').first();
            await expect(firstCard).toBeVisible({ timeout: 30_000 });

            // The pill: right after grid / list, 31px high, smallest first.
            const sizes = page.getByTestId('catalog-size-toggle');
            await expect(sizes).toHaveAttribute('aria-label', 'Cover size');
            const viewsBox = await box(page.getByTestId('catalog-view-toggle'));
            const sizesBox = await box(sizes);
            expect(sizesBox.x).toBeGreaterThan(viewsBox.x + viewsBox.width);
            expect(Math.round(sizesBox.height)).toBe(31);
            const buttons = sizes.locator('button');
            await expect(buttons).toHaveCount(4);
            const drawn: number[][] = [];
            for (let index = 0; index < 4; index += 1) {
                const cover = await box(
                    buttons.nth(index).locator('.catalog-toolbar__cover')
                );
                drawn.push([Math.round(cover.height), Math.round(cover.width)]);
                expect(Math.round((await box(buttons.nth(index))).height)).toBe(
                    25
                );
            }
            expect(drawn).toEqual([
                [8, 5],
                [11, 7],
                [13, 9],
                [16, 11],
            ]);
            // The e2e app speaks English: « Vignettes très petites » in French.
            const xsmall = page.getByTestId('catalog-size-xsmall');
            const medium = page.getByTestId('catalog-size-medium');
            await expect(xsmall).toHaveAttribute(
                'aria-label',
                'Extra-small covers'
            );
            await expect(medium).toHaveAttribute('aria-pressed', 'true');
            expect(await railWidth(page)).toBe('172px');
            const mediumWidth = (await box(firstCard)).width;
            expect(mediumWidth).toBeGreaterThanOrEqual(172);

            // « Très petites »: the old 112px cards, more of them a row.
            await xsmall.click();
            await expect(xsmall).toHaveAttribute('aria-pressed', 'true');
            await expect(medium).toHaveAttribute('aria-pressed', 'false');
            await expect
                .poll(() =>
                    page.evaluate(
                        () => document.documentElement.dataset['coverSize']
                    )
                )
                .toBe('xsmall');
            expect(await railWidth(page)).toBe('112px');
            await expect
                .poll(async () => (await box(firstCard)).width)
                .toBeLessThan(mediumWidth * 0.75);
            const smallWidth = (await box(firstCard)).width;
            expect(smallWidth).toBeGreaterThanOrEqual(112);
            expect(smallWidth).toBeLessThan(112 * 1.2);

            // Rows have no covers to size: the pill leaves, then comes back.
            await page.getByTestId('catalog-view-list').click();
            await expect(sizes).toHaveCount(0);
            await page.getByTestId('catalog-view-grid').click();
            await expect(sizes).toBeVisible();

            // Settings shows the size the toolbar chose.
            await openSettings(page);
            await openSettingsSection(page, 'appearance');
            await expect(page.getByTestId('cover-size-xsmall')).toHaveClass(
                /theme-switcher__option--selected/
            );
            await expect(page.getByTestId('cover-size-xsmall')).toContainText(
                'Extra small'
            );
        } finally {
            await closeElectronApp(app);
        }
    });

    // C123 2 (Hugo, 24 Nov 2026: « deux oui »): a new size keeps the same
    // title at the top — the first card under the bar and the header, even
    // half hidden there —, its row brought back under them, as the old
    // Aurora's grid did (D1207). At the top of the page nothing moves.
    test('keeps the same title at the top when the cover size changes (C123 2)', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(240_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        try {
            const grid = await openFilmsWith150Cards(page);
            // Medium covers: the first card of the 4th row, 40px of it
            // hidden under the header, its title still the one at the top.
            const anchor = await halfHideFourthRow(grid);
            expect(anchor.columns).toBeGreaterThan(2);
            await frames(page);
            expect(await titleAtTop(grid, anchor.key)).toMatchObject({
                key: anchor.key,
                onLine: false,
                lineUnderHeader: true,
            });

            // Bigger, then the smallest: the same title in the top row (not
            // always its first: the columns change), that row back under the
            // header, still there two frames later.
            const kept = {
                inTopRow: true,
                onLine: true,
                inSight: true,
                lineUnderHeader: true,
            };
            for (const size of ['large', 'xsmall'] as const) {
                await clickWhereDrawn(
                    page,
                    page.getByTestId(`catalog-size-${size}`)
                );
                await expect.poll(() => coverSizeOnPage(page)).toBe(size);
                // The pictures, before the verdict: the large one is the
                // case's (C123 2).
                await frames(page);
                await page.screenshot({
                    path: test.info().outputPath(`taille-${size}.png`),
                });
                await expect
                    .poll(() => titleAtTop(grid, anchor.key))
                    .toMatchObject(kept);
                await frames(page);
                expect(await titleAtTop(grid, anchor.key)).toMatchObject(kept);
            }

            // At the top of the page, nothing moves.
            await grid.evaluate((host) =>
                host.scrollTo({ top: 0, behavior: 'instant' })
            );
            await frames(page);
            await clickWhereDrawn(
                page,
                page.getByTestId('catalog-size-medium')
            );
            await expect.poll(() => coverSizeOnPage(page)).toBe('medium');
            await frames(page);
            expect(await grid.evaluate((host) => host.scrollTop)).toBe(0);
        } finally {
            await closeElectronApp(app);
        }
    });

    // 4-12-RETOUR-REGLAGES-F4 (C123 2, its rest): the size changed in
    // Settings, the way back to Films brings the same title to the top; the
    // same size, the same spot.
    test('keeps the title at the top across a size chosen in Settings (C123 2)', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(240_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        try {
            const grid = await openFilmsWith150Cards(page);
            const anchor = await halfHideFourthRow(grid, true);
            expect(anchor.columns).toBeGreaterThan(2);
            // The page notes the title at its top once a scroll has ended.
            expect(anchor.scrollEnded, 'the scroll ended').toBe(true);
            const before = await grid.evaluate((host) => host.scrollTop);

            // The same size: the same spot, the facade's px as before.
            await openSettings(page);
            await page.getByTestId('bar-tab-movies').click();
            await expect(page).toHaveURL(/\/vod/);
            await expect
                .poll(
                    async () =>
                        Math.abs(
                            (await grid.evaluate((host) => host.scrollTop)) -
                                before
                        ),
                    { message: 'the same size: the same spot' }
                )
                .toBeLessThanOrEqual(2);
            expect(await titleAtTop(grid, anchor.key)).toMatchObject({
                key: anchor.key,
                onLine: false,
                lineUnderHeader: true,
            });
            await frames(page);
            await frames(page);

            // Large covers chosen and saved in Settings, then back: that
            // title in the top row (not always its first: the columns
            // change), the row under the header.
            await openSettings(page);
            await openSettingsSection(page, 'appearance');
            await page.getByTestId('cover-size-large').click();
            await saveSettings(page);
            await page.getByTestId('bar-tab-movies').click();
            await expect(page).toHaveURL(/\/vod/);
            await expect.poll(() => coverSizeOnPage(page)).toBe('large');
            // The case's picture, before the verdict.
            await frames(page);
            await frames(page);
            await page.screenshot({
                path: test.info().outputPath('retour-reglages.png'),
            });
            const kept = {
                inTopRow: true,
                onLine: true,
                inSight: true,
                lineUnderHeader: true,
            };
            await expect
                .poll(() => titleAtTop(grid, anchor.key), {
                    message:
                        'large covers from Settings: the same title at the top',
                })
                .toMatchObject(kept);
            await frames(page);
            expect(await titleAtTop(grid, anchor.key)).toMatchObject(kept);
        } finally {
            await closeElectronApp(app);
        }
    });
});
