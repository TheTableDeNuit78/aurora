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
 * on that line (±2px, and its px from it), wholly in sight under the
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
            top,
            fromLine: top - line,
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
 * 150 cards in Films: 50 first, 50 more near the end, so the smallest covers
 * still scroll far enough to bring the title back, and a 4th row stands under
 * the header with the page still scrolling past it.
 */
async function load150Cards(grid: Locator): Promise<void> {
    await expect(grid.locator('mat-card').first()).toBeVisible({
        timeout: 30_000,
    });
    // By its height: only the rows near the screen are in the page
    // (5-FICHE-QUITTEE-LISTE-REVIENT-F3).
    await expect
        .poll(
            () =>
                grid.evaluate((host, selector) => {
                    host.scrollTo({ top: host.scrollHeight });
                    const tops = [
                        ...host.querySelectorAll<HTMLElement>(selector),
                    ].map((card) => card.getBoundingClientRect().top);
                    const columns = tops.filter(
                        (top) => Math.abs(top - tops[0]) < 8
                    ).length;
                    const height =
                        host.querySelector(':scope > .grid-list__grid')
                            ?.clientHeight ?? 0;
                    // Its rows, rounded: some are a line of title lower.
                    return (
                        Math.round(height / (tops[columns] - tops[0])) * columns
                    );
                }, CARDS),
            { timeout: 30_000 }
        )
        .toBeGreaterThanOrEqual(150);
}

/**
 * The first card of that row, 40px of it hidden under the header, its
 * title still the one at the top: its key and the row's columns. Reached as
 * a hand does, near it first: the rows above are drawn there, their guessed
 * height gone, before the place is read. With `untilScrollEnd`, once that
 * scroll has ended — where the page notes the title at its top
 * (4-12-RETOUR-REGLAGES-F4) —, or 5s without it.
 */
const halfHideRow = (grid: Locator, row: number, untilScrollEnd = false) =>
    grid.evaluate(
        async (host, { rowsAbove, waitForEnd }) => {
            const drawn = () => [
                ...host.querySelectorAll<HTMLElement>(
                    ':scope > .grid-list__grid > mat-card'
                ),
            ];
            const twoFrames = () =>
                new Promise((done) =>
                    requestAnimationFrame(() => requestAnimationFrame(done))
                );
            // From the first title down, their keys in order: only the rows
            // near the screen are in the page.
            host.scrollTo({ top: 0, behavior: 'instant' });
            await twoFrames();
            const cards = drawn();
            // The bar (the grid's padding), then the header (each card's
            // margin, 4-FILMS-TAB-EN-TETE-SAUTE-F4).
            const line =
                host.getBoundingClientRect().top +
                host.clientTop +
                (Number.parseFloat(getComputedStyle(host).scrollPaddingTop) ||
                    0) +
                (Number.parseFloat(
                    getComputedStyle(cards[0]).scrollMarginTop
                ) || 0);
            const firstTop = cards[0].getBoundingClientRect().top;
            const columns = cards.filter(
                (card) =>
                    Math.abs(card.getBoundingClientRect().top - firstTop) < 1
            ).length;
            const keys: (string | undefined)[] = [];
            const wanted = rowsAbove * columns;
            for (let known = -1; keys.length <= wanted;) {
                for (const { dataset } of drawn()) {
                    const key = dataset['catalogFocusKey'];
                    if (!keys.includes(key)) keys.push(key);
                }
                if (keys.length === known) break;
                known = keys.length;
                if (known > wanted) break;
                host.scrollTop += host.clientHeight / 2;
                await twoFrames();
            }
            const card = drawn().find(
                ({ dataset }) => dataset['catalogFocusKey'] === keys[wanted]
            );
            if (!card) throw new Error('that row is not in the list');
            // `above` px of the card over the line; whether the scroll ended.
            const scrollTo = (above: number, within: number) =>
                new Promise<boolean>((done) => {
                    host.addEventListener('scrollend', () => done(true), {
                        once: true,
                    });
                    setTimeout(() => done(false), within);
                    host.scrollTop +=
                        card.getBoundingClientRect().top - line + above;
                });
            await scrollTo(-200, 1_000);
            await twoFrames();
            const ended = scrollTo(40, 5_000);
            return {
                key: card.dataset['catalogFocusKey'],
                columns,
                scrollEnded: waitForEnd && (await ended),
            };
        },
        { rowsAbove: row - 1, waitForEnd: untilScrollEnd }
    );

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

test.describe('The cover sizes of Films and Series (C61 2 B)', () => {
    test('sizes the Films covers from the toolbar and from Settings, the title at the top kept (C123 2), Tab never scrolling', async ({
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

            // C123 2 (Hugo, 24 Nov 2026: « deux oui »): a new size keeps the same
            // title at the top — the first card under the bar and the header, even
            // half hidden there —, its row brought back under them, as the old
            // Aurora's grid did (D1207). At the top of the page nothing moves.
            await test.step('a size chosen on the page keeps the same title at the top (C123 2)', async () => {
                await page.getByTestId('bar-tab-movies').click();
                await expect(page).toHaveURL(/\/vod/);
                await medium.click();
                await expect(medium).toHaveAttribute('aria-pressed', 'true');
                await load150Cards(grid);
                // Medium covers: the first card of the 4th row, 40px of it
                // hidden under the header, its title still the one at the top.
                const anchor = await halfHideRow(grid, 4);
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
                    expect(await titleAtTop(grid, anchor.key)).toMatchObject(
                        kept
                    );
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
            });

            // 5-FILMS-COLONNE-TIREE-A-COUP-F6: the categories column dragged,
            // each pixel measured every card and drew the page anew (a frame
            // of 38 to 69 ms). The cards stretch alone, less tall when they are
            // narrower: the title at the top stays where it is all the same.
            await test.step('the categories column dragged draws nothing anew, and keeps the title at the top', async () => {
                // At rest the rows missing join, one by one: until the last.
                // Before the 12th is looked for too: a few of them there, half
                // a screen further showed no new card, and it was not found.
                let known = -1;
                const allThere = async () => {
                    known = -1;
                    await expect
                        .poll(
                            async () => {
                                const before = known;
                                known = await grid.locator('mat-card').count();
                                return known === before;
                            },
                            { intervals: [1_000], timeout: 60_000 }
                        )
                        .toBe(true);
                };
                await allThere();
                const anchor = await halfHideRow(grid, 12);
                await allThere();
                const before = await titleAtTop(grid, anchor.key);
                expect(before.key).toBe(anchor.key);

                // 40px, on the side where no column of cards comes or goes.
                const by = await grid.evaluate((host) => {
                    const list = host.querySelector(
                        ':scope > .grid-list__grid'
                    ) as Element;
                    const room = getComputedStyle(list)
                        .gridTemplateColumns.split(' ')
                        .reduce(
                            (sum, px) => sum + Number.parseFloat(px) - 172,
                            0
                        );
                    return room > 50 ? 40 : -40;
                });
                const column = page.locator('aside.context-panel--showcase');
                const handle = column.locator(':scope > .resize-handle');
                const columns = () =>
                    grid.evaluate(
                        (host) =>
                            getComputedStyle(
                                host.querySelector(
                                    ':scope > .grid-list__grid'
                                ) as Element
                            ).gridTemplateColumns.split(' ').length
                    );
                const drawn = await columns();
                const columnWidth = () =>
                    column.evaluate((el) =>
                        Number.parseFloat(getComputedStyle(el).width)
                    );
                // Then 160px, where a column of cards goes, and comes back.
                for (const [way, width, photo] of [
                    [by, 260 + by, 'colonne-tiree'],
                    [-by, 260, 'colonne-ramenee'],
                    [160, 420, 'colonne-rangees-refaites'],
                    [-160, 260, 'colonne-rangees-rendues'],
                ] as const) {
                    const at = await box(handle);
                    const x = Math.round(at.x + at.width / 2);
                    const y = Math.round(
                        Math.max(at.y + 10, Math.min(at.y + at.height / 2, 880))
                    );
                    await page.mouse.move(x, y);
                    await page.mouse.down();
                    await frames(page);
                    // A few px down and back, in the same row, and not by the
                    // grid: the title it holds is the same. With the first of
                    // the row instead, the columns back left the list a row
                    // too high.
                    for (const px of [6, -6]) {
                        await grid.evaluate((host, more) => {
                            host.scrollTop += more;
                        }, px);
                        await frames(page);
                    }
                    // Until it is let go, and the cards read: how far the title
                    // at the top went, and, told only, the longest frame.
                    await grid.evaluate((host, key) => {
                        const list = host.querySelector(
                            ':scope > .grid-list__grid'
                        ) as Element;
                        const cards = [...list.children].filter(
                            ({ nodeName }) => nodeName === 'MAT-CARD'
                        ) as HTMLElement[];
                        const card = cards.find(
                            ({ dataset }) => dataset['catalogFocusKey'] === key
                        ) as HTMLElement;
                        const { top, bottom } = host.getBoundingClientRect();
                        const told = {
                            last: 0,
                            longest: 0,
                            moved: 0,
                            there: cards.length,
                            onScreen: cards.filter((each) => {
                                const box = each.getBoundingClientRect();
                                return box.bottom > top && box.top < bottom;
                            }),
                            over: false,
                        };
                        const place = () => card.getBoundingClientRect().top;
                        const start = place();
                        // Told after the grid, whose own observer is older:
                        // what the frame is about to show.
                        new ResizeObserver(() => {
                            const moved = Math.abs(place() - start);
                            told.moved = Math.max(told.moved, moved);
                        }).observe(list);
                        const each = (time: number) => {
                            const lasted = told.last ? time - told.last : 0;
                            told.longest = Math.max(told.longest, lasted);
                            told.last = time;
                            if (!told.over) requestAnimationFrame(each);
                        };
                        requestAnimationFrame(each);
                        Object.assign(window, { columnDragged: told });
                    }, anchor.key);
                    await page.mouse.move(x + way, y, { steps: 40 });
                    await frames(page);
                    // The cursor of the drag over the page, not on every element.
                    expect(
                        await page.evaluate(
                            ([left, top]) => [
                                document.elementFromPoint(left, top)?.nodeName,
                                getComputedStyle(document.body, '::after')
                                    .cursor,
                            ],
                            [x + way + 300, y]
                        )
                    ).toEqual(['BODY', 'col-resize']);
                    await page.mouse.up();
                    await expect.poll(columnWidth).toBe(width);
                    // Read once the column is let go, the cards are drawn; the
                    // rows far from the screen come back at rest.
                    await page.evaluate(
                        () => new Promise((done) => setTimeout(done, 500))
                    );
                    const told = await page.evaluate(() => {
                        const { columnDragged } = window as unknown as {
                            columnDragged: {
                                longest: number;
                                moved: number;
                                there: number;
                                onScreen: Element[];
                                over: boolean;
                            };
                        };
                        columnDragged.over = true;
                        const { onScreen, ...rest } = columnDragged;
                        const gone = onScreen.filter(
                            ({ isConnected }) => !isConnected
                        ).length;
                        return { ...rest, onScreen: onScreen.length, gone };
                    });
                    await frames(page);
                    await page.screenshot({
                        path: test.info().outputPath(`${photo}.png`),
                    });
                    const now = await titleAtTop(grid, anchor.key);
                    console.log(
                        `SEEN column ${width}: ${JSON.stringify({ ...told, before, now, known })}`
                    );
                    const which = `${photo}, ${width}px`;
                    expect((await columns()) < drawn, which).toBe(way === 160);
                    expect(now, which).toMatchObject({
                        inTopRow: true,
                        lineUnderHeader: true,
                    });
                    expect(told.onScreen).toBeGreaterThan(0);
                    expect(
                        told.gone,
                        `${which}: cards on screen built again`
                    ).toBe(0);
                    expect(
                        told.moved,
                        `${which}: px the title went while dragged`
                    ).toBeLessThanOrEqual(2);
                    // On the screen: at 160px the header grows a row, and the
                    // line goes down with it.
                    expect(
                        Math.abs(now.top - before.top),
                        `${which}: px the title is from its place`
                    ).toBeLessThanOrEqual(2);
                    await allThere();
                }
                await expect(page.locator('body')).not.toHaveClass(
                    /resizing-active/
                );

                // Widened again, then the double-click that gives the column
                // its width back: no drag.
                const at = await box(handle);
                const x = Math.round(at.x + at.width / 2);
                const y = Math.round(
                    Math.max(at.y + 10, Math.min(at.y + at.height / 2, 880))
                );
                await page.mouse.move(x, y);
                await page.mouse.down();
                await page.mouse.move(x + 100, y, { steps: 10 });
                await frames(page);
                /** The two frames that follow, before any slide could end. */
                const widthsAfter = (clientX: number, ...types: string[]) =>
                    column.evaluate(
                        async (el, mouse) => {
                            for (const type of mouse.types) {
                                document.dispatchEvent(
                                    new MouseEvent(type, {
                                        clientX: mouse.clientX,
                                        bubbles: true,
                                    })
                                );
                            }
                            const seen: string[] = [];
                            while (seen.length < 2) {
                                await new Promise(requestAnimationFrame);
                                seen.push(getComputedStyle(el).width);
                            }
                            return seen;
                        },
                        { clientX, types }
                    );
                // Under the mouse, not sliding behind it: the grid went on
                // changing once the column was let go.
                expect(
                    await widthsAfter(x + 130, 'mousemove'),
                    'held: the column, frame after frame'
                ).toEqual(['390px', '390px']);
                // Let go as it moves, the last move and the release in one
                // frame: there at once too.
                expect(
                    await widthsAfter(x + 160, 'mousemove', 'mouseup'),
                    'let go as it moves: the column, frame after frame'
                ).toEqual(['420px', '420px']);
                await page.mouse.up();
                await expect.poll(columns).toBeLessThan(drawn);
                await allThere();
                await page.mouse.dblclick(x + 160, y);
                await expect.poll(columnWidth).toBe(260);
                await expect.poll(columns).toBe(drawn);
                await frames(page);
                await page.screenshot({
                    path: test.info().outputPath('colonne-double-clic.png'),
                });
                // The header tells its line at rest (`catalog-header-line.ts`).
                await expect
                    .poll(() => titleAtTop(grid, anchor.key), {
                        message: 'the double-click on the handle',
                    })
                    .toMatchObject({ inTopRow: true, lineUnderHeader: true });
                // The header lost a row on the way: the title did not follow.
                expect(
                    Math.abs(
                        (await titleAtTop(grid, anchor.key)).top - before.top
                    ),
                    'the double-click: px the title is from its place'
                ).toBeLessThanOrEqual(2);
            });

            // 4-12-RETOUR-REGLAGES-F4 (C123 2, its rest): the size changed in
            // Settings, the way back to Films brings the same title to the top; the
            // same size, the same spot. Deep in the list, the 12th row
            // (3R-TAILLE-REGLAGES-RETOUR-UNE-RANGEE-TROP-BAS-F5): the rows near the
            // top are drawn as the page opens, those further down count for a guess
            // until then, and pushed the title a row down with large covers.
            await test.step('a size chosen in Settings keeps it too, on the way back (C123 2)', async () => {
                await load150Cards(grid);
                await expect(medium).toHaveAttribute('aria-pressed', 'true');
                const anchor = await halfHideRow(grid, 12, true);
                expect(anchor.columns).toBeGreaterThan(2);
                // The page notes the title at its top once a scroll has ended.
                expect(anchor.scrollEnded, 'the scroll ended').toBe(true);
                // The title's place, not the px of the scroll: the rows far above,
                // drawn or not, change the px and never what is on screen.
                const before = (await titleAtTop(grid, anchor.key)).fromLine;
                expect(Math.abs(before + 40)).toBeLessThanOrEqual(2);

                // The same size: the title at the very place it was.
                await openSettings(page);
                await page.getByTestId('bar-tab-movies').click();
                await expect(page).toHaveURL(/\/vod/);
                await expect
                    .poll(
                        async () =>
                            Math.abs(
                                (await titleAtTop(grid, anchor.key)).fromLine -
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

                // Large covers chosen and saved in Settings, then back, then
                // small ones: that title in the top row (not always its first:
                // the columns change), the row under the header, and still there
                // once the rows above are drawn.
                const kept = {
                    inTopRow: true,
                    onLine: true,
                    inSight: true,
                    lineUnderHeader: true,
                };
                for (const size of ['large', 'small'] as const) {
                    await openSettings(page);
                    await openSettingsSection(page, 'appearance');
                    await page.getByTestId(`cover-size-${size}`).click();
                    await saveSettings(page);
                    await page.getByTestId('bar-tab-movies').click();
                    await expect(page).toHaveURL(/\/vod/);
                    await expect.poll(() => coverSizeOnPage(page)).toBe(size);
                    // The case's picture, before the verdict.
                    await frames(page);
                    await frames(page);
                    await page.screenshot({
                        path: test
                            .info()
                            .outputPath(`retour-reglages-${size}.png`),
                    });
                    await expect
                        .poll(() => titleAtTop(grid, anchor.key), {
                            message: `${size} covers from Settings: the same title at the top`,
                        })
                        .toMatchObject(kept);
                    await frames(page);
                    await frames(page);
                    expect(await titleAtTop(grid, anchor.key)).toMatchObject(
                        kept
                    );
                }
            });

            // 4-FILMS-TAB-EN-TETE-SAUTE-F4, the keyboard last: it leaves a card
            // focused.
            await load150Cards(grid);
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
