import type { Locator, Page } from '@playwright/test';
import {
    addXtreamPortal,
    catalogListSearchSelector,
    closeElectronApp,
    expect,
    fillCatalogListSearch,
    launchElectronApp,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';

// ---------------------------------------------------------------------------
// What was left of the old Films and Series pages (Hugo, 24 Nov 2026 at
// 14:50: « assure que […] les 4 ecrans sont bien fini a 100% »), read against
// `notes/ecrans-ancien/films.md`, `series.md` and the old `styles.css`.
// ---------------------------------------------------------------------------

/** The bar's band (barre.md § 1.5). */
const BAR_BAND = 90;
const GRID = 'app-grid-list.category-content-grid--showcase';

async function frames(page: Page) {
    await page.evaluate(
        () =>
            new Promise<void>((done) =>
                requestAnimationFrame(() => requestAnimationFrame(() => done()))
            )
    );
}

async function box(locator: Locator) {
    const found = await locator.boundingBox();
    expect(found).not.toBeNull();
    return found as NonNullable<typeof found>;
}

const near = (a: number, b: number, by = 1) =>
    expect(Math.abs(a - b)).toBeLessThanOrEqual(by);

/** Films or Series on « Tout », its cards drawn. */
async function openTab(page: Page, tab: 'movies' | 'series') {
    await page.getByTestId(`bar-tab-${tab}`).click();
    await expect(page.locator(`${GRID} mat-card`).first()).toBeVisible({
        timeout: 30_000,
    });
    await frames(page);
}

async function start(page: Page) {
    await page.setViewportSize({ width: 1600, height: 900 });
    await addXtreamPortal(page);
    await waitForXtreamWorkspaceReady(page);
}

test.describe('Films and Series: the last of the old pages', () => {
    for (const tab of ['movies', 'series'] as const) {
        test(`${tab}: the page's 16px scrollbar, 20px after the handle, 16px between the cards, the iris on hover, the watch status as the sort list`, async ({
            dataDir,
            request,
        }) => {
            test.setTimeout(180_000);
            await resetMockServers(request, ['xtream']);
            const app = await launchElectronApp(dataDir);
            const page = app.mainWindow;
            try {
                await start(page);
                await openTab(page, tab);
                const grid = page.locator(GRID);

                // The old `::-webkit-scrollbar` (D566): 16px, as the column's.
                expect(
                    await grid.evaluate(
                        (own: HTMLElement) => own.offsetWidth - own.clientWidth
                    )
                ).toBe(16);

                // The old `.catMain { padding-left: 20px }`, after the 7px
                // handle: the toolbar and the cards.
                const column = await box(
                    page.locator(
                        '.workspace-shell.catalog-showcase app-workspace-shell-context-sidebar'
                    )
                );
                const main = column.x + column.width + 7 + 20;
                near(
                    (await box(page.locator('.catalog-showcase-header'))).x,
                    main
                );
                near((await box(grid.locator('mat-card').first())).x, main);

                // 16px between the cards, whatever their size.
                const sizes = page
                    .getByTestId('catalog-size-toggle')
                    .locator('button');
                await expect(sizes).toHaveCount(4);
                for (let size = 0; size < 4; size++) {
                    await sizes.nth(size).click();
                    await frames(page);
                    const first = await box(grid.locator('mat-card').nth(0));
                    const second = await box(grid.locator('mat-card').nth(1));
                    near(second.x - (first.x + first.width), 16, 0.5);
                }
                await sizes.nth(2).click();
                await frames(page);

                // The watch status (C170 a, Affiner's), drawn as the sort
                // list beside it: Films only, Series has no watch status.
                const look = (selector: string) =>
                    page.locator(selector).evaluate((own: HTMLElement) => {
                        const style = getComputedStyle(own);
                        return {
                            height: Math.round(own.offsetHeight),
                            text: `${style.fontSize} ${style.fontWeight}`,
                            frame: `${style.borderTopWidth} ${style.borderTopStyle} ${style.borderTopColor}`,
                            radius: style.borderTopLeftRadius,
                            fill: style.backgroundColor,
                            ink: style.color,
                            padding: `${style.paddingTop} ${style.paddingLeft} ${style.paddingRight}`,
                        };
                    });
                await expect(page.locator('.refine-action')).toHaveCount(0);
                const watch = page.locator(
                    '.catalog-toolbar [data-test-id="catalog-watch-select"]'
                );
                if (tab === 'movies') {
                    expect(
                        await look(
                            '.catalog-toolbar [data-test-id="catalog-watch-select"]'
                        )
                    ).toEqual(
                        await look(
                            '.catalog-toolbar [data-test-id="catalog-sort-select"]'
                        )
                    );
                } else {
                    await expect(watch).toHaveCount(0);
                }

                // The old `.mediaCard:hover .poster`: its line and its glow in
                // the iris (#7c5cff), not the selection's lighter one.
                const card = grid.locator('mat-card').first();
                await card.scrollIntoViewIfNeeded();
                await card.hover();
                await expect
                    .poll(() =>
                        card
                            .locator('.card-thumbnail-container')
                            .evaluate((own) => getComputedStyle(own).boxShadow)
                    )
                    .toMatch(/0\.486\d* 0\.360\d* 1 \/ 0\.45/);
                await page.screenshot({
                    path: test.info().outputPath(`${tab}-finitions.png`),
                });
            } finally {
                await closeElectronApp(app);
            }
        });
    }

    test('fills the list view’s thumbnail with its whole poster', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(180_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        try {
            await start(page);
            await openTab(page, 'movies');
            await page.getByTestId('catalog-view-list').click();
            const thumb = page.locator(`${GRID} .grid-row-thumb`).first();
            await expect(thumb.locator('img')).toBeVisible({ timeout: 20_000 });
            await frames(page);
            const frame = await box(thumb);
            const picture = await box(thumb.locator('img'));
            expect([frame.width, frame.height]).toEqual([34, 46]);
            expect(picture).toEqual(frame);
        } finally {
            await closeElectronApp(app);
        }
    });

    test('starts the title 20px under the bar during a search, and says an empty list as the old page', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(240_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        try {
            await start(page);
            await openTab(page, 'movies');
            const grid = page.locator(GRID);
            const cards = grid.locator('mat-card');
            const categories = page.locator('.category-item');

            // « Tout », nothing found: the old `.state`, its 22px glass over
            // « Rien à afficher ici. », 14px, in 220px.
            await fillCatalogListSearch(page, 'zzzzqqq');
            const state = grid.getByTestId('catalog-empty');
            await expect(state).toBeVisible({ timeout: 20_000 });
            await expect(state).toHaveText('Nothing to show here.');
            await expect(grid.locator('app-playlist-error-view')).toHaveCount(
                0
            );
            await frames(page);
            near((await box(state)).height, 220, 2);
            near((await box(state.locator('mat-icon'))).width, 22);
            expect(
                await state
                    .locator('p')
                    .evaluate((own) => getComputedStyle(own).fontSize)
            ).toBe('14px');
            near(
                (await box(page.locator('h1.catalog-page-title'))).y,
                BAR_BAND + 20
            );
            await page.screenshot({
                path: test.info().outputPath('recherche-tout.png'),
            });

            // A title of the first category, looked for in the second: the
            // page says where it is (the old `VideAilleurs`, D635).
            // Each category is judged once the grid shows its own list — the
            // button chosen and the first cards changed, as IPTVnator's
            // `movies-category` probe waits (xtream-ui-action-probe.ts): read
            // right after the click, « here » was once still the first card of
            // « Tout » (21 Dec. 2026: « 1 movie in “Fantasy” », not “Action”).
            const firstCards = () =>
                cards.evaluateAll((own) =>
                    own
                        .slice(0, 6)
                        .map((card) => card.getAttribute('title') ?? '')
                        .join('|')
                );
            const showsItsList = async (index: number, before: string) => {
                await expect(categories.nth(index)).toHaveAttribute(
                    'aria-current',
                    'true'
                );
                await expect
                    .poll(firstCards, { timeout: 20_000 })
                    .not.toBe(before);
                await expect(grid.locator('.grid-skeleton-card')).toHaveCount(
                    0
                );
                await expect(cards.first()).toBeVisible();
            };
            await fillCatalogListSearch(page, '');
            await expect(state).toBeHidden({ timeout: 20_000 });
            await expect(cards.first()).toBeVisible({ timeout: 20_000 });
            await expect(grid.locator('.grid-skeleton-card')).toHaveCount(0);
            const all = await firstCards();
            await categories.nth(0).click();
            await showsItsList(0, all);
            const here = (await cards.first().getAttribute('title')) ?? '';
            expect(here.length).toBeGreaterThan(3);
            const home = (
                (await categories.nth(0).locator('.nav-item-label').count())
                    ? await categories
                          .nth(0)
                          .locator('.nav-item-label')
                          .innerText()
                    : await categories.nth(0).innerText()
            )
                .split('\n')[0]
                .trim();
            const first = await firstCards();
            await categories.nth(1).click();
            await showsItsList(1, first);
            await fillCatalogListSearch(page, here);
            const elsewhere = grid.getByTestId('catalog-empty-genre');
            await expect(elsewhere).toBeVisible({ timeout: 20_000 });
            await expect(elsewhere.locator('h2')).toContainText(`“${here}”`);
            await expect(elsewhere.locator('p')).toContainText(
                `1 movie in “${home}”`
            );
            const actions = elsewhere.locator('button');
            await expect(actions).toHaveText([
                'Search all movies',
                'Search everywhere',
                'Clear',
            ]);
            await frames(page);
            expect(
                await elsewhere.locator('h2').evaluate((own) => {
                    const style = getComputedStyle(own);
                    return style.fontSize;
                })
            ).toBe('22px');
            await page.screenshot({
                path: test.info().outputPath('recherche-genre.png'),
            });

            // « Clear » empties the field; the genre shows its list again.
            await actions.nth(2).click();
            await expect(page.locator(catalogListSearchSelector)).toHaveValue(
                ''
            );
            await expect(cards.first()).toBeVisible({ timeout: 20_000 });

            // « Search all movies » opens « Tout » with the same words.
            await fillCatalogListSearch(page, here);
            await expect(elsewhere).toBeVisible({ timeout: 20_000 });
            await actions.nth(0).click();
            await expect(cards.first()).toHaveAttribute('title', here, {
                timeout: 20_000,
            });
            await expect(page.locator(catalogListSearchSelector)).toHaveValue(
                here
            );

            // Nowhere in the films: « Search everywhere » comes first, to the
            // Search page with the same words.
            await fillCatalogListSearch(page, '');
            await categories.nth(1).click();
            await expect(cards.first()).toBeVisible({ timeout: 20_000 });
            await fillCatalogListSearch(page, 'zzzzqqq');
            await expect(elsewhere).toBeVisible({ timeout: 20_000 });
            await expect(elsewhere.locator('p')).toHaveText(
                'Nor anywhere in the movies: Search also looks through the series and the channels.'
            );
            await expect(actions).toHaveText(['Search everywhere', 'Clear']);
            await actions.nth(0).click();
            await expect(page).toHaveURL(/search\?q=zzzzqqq/);
        } finally {
            await closeElectronApp(app);
        }
    });

    test('a loading grid draws the old ghost cards', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(180_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        try {
            await start(page);
            await openTab(page, 'series');
            // The store answers too fast to catch the loading: one ghost
            // card, as `grid-list.component.html` draws it, in the grid.
            const ghost = await page.locator(GRID).evaluate((grid) => {
                const cards = grid.querySelector('.grid-list__grid') as Element;
                const scope = cards
                    .getAttributeNames()
                    .find((name) => name.startsWith('_ngcontent')) as string;
                const draw = (name: string, into: Element) => {
                    const own = document.createElement('div');
                    own.className = name;
                    own.setAttribute(scope, '');
                    into.append(own);
                    return own;
                };
                const card = draw('grid-skeleton-card', cards);
                const thumb = draw('grid-skeleton-thumb', card);
                const badge = draw('grid-skeleton-badge', thumb);
                const title = draw('grid-skeleton-title', card);
                const line = draw(
                    'grid-skeleton-line grid-skeleton-line--primary',
                    title
                );
                const short = draw(
                    'grid-skeleton-line grid-skeleton-line--secondary',
                    title
                );
                const at = (own: Element) => own.getBoundingClientRect();
                const style = (own: Element) => getComputedStyle(own);
                // Once (window 1's Electron run, 27 Nov 2026 at 02:05), the
                // ghost card had no box at all (ratio NaN), then 3 and 5
                // runs passed: the cause was never seen. A ghost card with
                // no box now says what held it, instead of a bare NaN.
                const noBox = (): Record<string, unknown> | null => {
                    if (at(thumb).width > 0) return null;
                    const held: string[] = [];
                    for (
                        let node: Element | null = card;
                        node;
                        node = node.parentElement
                    ) {
                        const own = style(node);
                        if (
                            own.display === 'none' ||
                            own.display === 'contents' ||
                            own.visibility !== 'visible' ||
                            own.contentVisibility !== 'visible' ||
                            own.transform !== 'none'
                        ) {
                            const name = [
                                node.tagName.toLowerCase(),
                                ...Array.from(node.classList).slice(0, 3),
                            ].join('.');
                            held.push(
                                `${name} display:${own.display} visibility:${own.visibility} content-visibility:${own.contentVisibility} transform:${own.transform}`
                            );
                        }
                    }
                    return {
                        connected: card.isConnected,
                        viewport: [innerWidth, innerHeight],
                        visibility: document.visibilityState,
                        grid: [
                            at(cards).width,
                            at(cards).height,
                            style(cards).display,
                            style(cards).gridTemplateColumns,
                        ],
                        card: [
                            at(card).width,
                            at(card).height,
                            style(card).display,
                        ],
                        children: cards.children.length,
                        held,
                    };
                };
                return {
                    noBox: noBox(),
                    ratio: at(thumb).height / at(thumb).width,
                    radius: style(thumb).borderTopLeftRadius,
                    border: style(thumb).borderTopWidth,
                    badge: style(badge).display,
                    gaps: [
                        at(line).top - at(thumb).bottom,
                        at(short).top - at(line).bottom,
                    ],
                    lines: [line, short].map((own) => [
                        at(own).height,
                        Math.round((at(own).width / at(card).width) * 100),
                        style(own).borderTopLeftRadius,
                    ]),
                    sweep: [thumb, line].map(
                        (own) =>
                            `${style(own).backgroundSize} ${style(own).animationDuration}`
                    ),
                    glint: getComputedStyle(thumb, '::after').content,
                };
            });
            // No box means a ratio NaN or Infinity: it fails as it did,
            // with the state that held it.
            expect(ghost.noBox, 'the ghost card has a box').toBeNull();
            expect(Math.abs(ghost.ratio - 1.5)).toBeLessThan(0.01);
            expect(ghost.radius).toBe('9px');
            expect(ghost.border).toBe('0px');
            expect(ghost.badge).toBe('none');
            for (const gap of ghost.gaps) near(gap, 8, 0.5);
            expect(ghost.lines).toEqual([
                [11, 100, '4px'],
                [11, 55, '4px'],
            ]);
            expect(ghost.sweep).toEqual(['400% 100% 1.3s', '400% 100% 1.3s']);
            expect(ghost.glint).toBe('none');
        } finally {
            await closeElectronApp(app);
        }
    });

    test('a watch status no film matches keeps the showcase, the title and the header', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(180_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        try {
            await start(page);
            await openTab(page, 'movies');
            const places = async () => ({
                showcase: await box(page.locator('lib-catalog-hero')),
                title: await box(page.locator('h1.catalog-page-title')),
                header: await box(page.locator('.catalog-showcase-header')),
                column: await box(
                    page.locator(
                        '.workspace-shell.catalog-showcase app-workspace-shell-context-sidebar'
                    )
                ),
            });
            const before = await places();

            // The watch status beside the sort list (C170 a), lit once chosen.
            const watch = page.getByTestId('catalog-watch-select');
            await watch.selectOption('in-progress');
            await expect(watch).toHaveClass(/is-on/);
            const state = page.locator('.watch-filter-state');
            await expect(state).toBeVisible();
            await expect(page.locator(`${GRID} mat-card`)).toHaveCount(0);
            await expect(page.locator('lib-catalog-hero')).toBeVisible();

            // Nothing above the cards moves.
            await expect
                .poll(async () => {
                    const now = await places();
                    return (['showcase', 'title', 'header', 'column'] as const)
                        .filter(
                            (part) =>
                                Math.abs(now[part].x - before[part].x) > 1 ||
                                Math.abs(now[part].y - before[part].y) > 1
                        )
                        .join(' ');
                })
                .toBe('');

            // The state, as the old `VideAilleurs`: in the cards' place,
            // once risen.
            await state.evaluate((own) =>
                Promise.all(own.getAnimations().map((rise) => rise.finished))
            );
            const header = await box(page.locator('.catalog-showcase-header'));
            const head = await box(state.locator('h3'));
            near(head.y - (header.y + header.height), 56);
            near(
                head.x + head.width / 2,
                header.x + header.width / 2,
                // The title's own wrapping box, in the cards' width.
                2
            );
            const text = (selector: string) =>
                state.locator(selector).evaluate((own) => {
                    const style = getComputedStyle(own);
                    return `${style.fontSize} ${style.fontWeight}`;
                });
            expect(await text('h3')).toBe('22px 700');
            expect(await text('p')).toBe('14px 400');
            const clear = state.locator('.watch-filter-clear');
            expect((await box(clear)).height).toBe(39);
            expect(
                await clear.evaluate((own) => {
                    const style = getComputedStyle(own);
                    return `${style.borderTopLeftRadius} ${style.backgroundImage.slice(0, 15)}`;
                })
            ).toBe('9px linear-gradient');
            await page.screenshot({
                path: test.info().outputPath('films-en-cours-vide.png'),
            });

            await clear.click();
            await expect(
                page.locator(`${GRID} mat-card`).first()
            ).toBeVisible();
            // Its button leaves with the state: the focus goes to the list,
            // back on « All movies ».
            await expect(watch).toBeFocused();
            await expect(watch).toHaveValue('');
            await expect(watch).not.toHaveClass(/is-on/);
        } finally {
            await closeElectronApp(app);
        }
    });
});
