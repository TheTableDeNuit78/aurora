import { Page } from '@playwright/test';
import {
    addStalkerPortal,
    addXtreamPortal,
    clickCategoryByNameExact,
    closeElectronApp,
    defaultXtreamPassword,
    defaultXtreamUsername,
    expect,
    fillCatalogListSearch,
    fillWorkspaceSearch,
    expectPathname,
    launchElectronApp,
    openWorkspaceSection,
    resetMockServers,
    test,
    waitForStalkerCatalog,
    waitForPortalDebugEvent,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import {
    fetchStalkerCategoryFixture,
    fetchXtreamLiveFixture,
    fetchXtreamSeriesFixture,
    fetchXtreamVodFixture,
    getXtreamDateValue,
    getXtreamTitle,
} from './portal-mock-fixtures';
import {
    closeDesktopMini,
    expectChannelPicture,
    routePlayableStreams,
} from './playable-stream-fixture';

test.describe('Electron Catalog Sorting', () => {
    // One launch for the account's sorts: Films and Séries, then Direct, whose
    // channel plays, last. Each keeps its own sort.
    test('sorts Xtream VOD and series, then live channels, and keeps each chosen sort after a revisit', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(120_000);
        await resetMockServers(request, ['xtream']);
        const vodFixture = await fetchXtreamVodFixture(
            request,
            xtreamCredentials
        );
        const seriesFixture = await fetchXtreamSeriesFixture(
            request,
            xtreamCredentials
        );
        const expectedVodDateDesc = [...vodFixture.items]
            .sort(
                (left, right) =>
                    getXtreamDateValue(right) - getXtreamDateValue(left)
            )
            .map((item) => getXtreamTitle(item))
            .slice(0, visibleComparisonSize);
        const expectedVodDateAsc = [...vodFixture.items]
            .sort(
                (left, right) =>
                    getXtreamDateValue(left) - getXtreamDateValue(right)
            )
            .map((item) => getXtreamTitle(item))
            .slice(0, visibleComparisonSize);
        const expectedVodNameAsc = [...vodFixture.items]
            .map((item) => getXtreamTitle(item))
            .sort(collator.compare)
            .slice(0, visibleComparisonSize);
        const expectedVodNameDesc = [...vodFixture.items]
            .map((item) => getXtreamTitle(item))
            .sort(collator.compare)
            .reverse()
            .slice(0, visibleComparisonSize);
        const expectedSeriesNameAsc = [...seriesFixture.items]
            .map((item) => getXtreamTitle(item))
            .sort(collator.compare)
            .slice(0, visibleComparisonSize);
        const liveFixture = await fetchXtreamLiveFixture(
            request,
            xtreamCredentials
        );
        const expectedServerOrder = liveFixture.items
            .map((item) => getXtreamTitle(item))
            .filter((title, index, titles) => titles.indexOf(title) === index)
            .slice(0, 5);
        const expectedAscending = liveFixture.items
            .map((item) => getXtreamTitle(item))
            .filter((title, index, titles) => titles.indexOf(title) === index)
            .sort(collator.compare)
            .slice(0, 5);
        const expectedDescending = liveFixture.items
            .map((item) => getXtreamTitle(item))
            .filter((title, index, titles) => titles.indexOf(title) === index)
            .sort(collator.compare)
            .reverse()
            .slice(0, 5);
        const app = await launchElectronApp(dataDir);

        try {
            await routePlayableStreams(app.mainWindow);
            await addXtreamPortal(app.mainWindow);
            await waitForXtreamWorkspaceReady(app.mainWindow);

            await test.step('VOD and series content', async () => {
                await openWorkspaceSection(app.mainWindow, 'Movies');
                await clickCategoryByNameExact(
                    app.mainWindow,
                    vodFixture.categoryName
                );
                await expectVisibleGridTitles(
                    app.mainWindow,
                    expectedVodDateDesc
                );

                await setContentSortMode(
                    app.mainWindow,
                    'Date Added (Oldest First)'
                );
                await expectVisibleGridTitles(
                    app.mainWindow,
                    expectedVodDateAsc
                );

                await setContentSortMode(app.mainWindow, 'Name A-Z');
                await expectVisibleGridTitles(
                    app.mainWindow,
                    expectedVodNameAsc
                );

                await setContentSortMode(app.mainWindow, 'Name Z-A');
                await expectVisibleGridTitles(
                    app.mainWindow,
                    expectedVodNameDesc
                );

                await openWorkspaceSection(app.mainWindow, 'Series');
                await clickCategoryByNameExact(
                    app.mainWindow,
                    seriesFixture.categoryName
                );
                await setContentSortMode(app.mainWindow, 'Name A-Z');
                await expectVisibleGridTitles(
                    app.mainWindow,
                    expectedSeriesNameAsc
                );

                await openWorkspaceSection(app.mainWindow, 'Live TV');
                await openWorkspaceSection(app.mainWindow, 'Series');
                await clickCategoryByNameExact(
                    app.mainWindow,
                    seriesFixture.categoryName
                );
                await expectVisibleGridTitles(
                    app.mainWindow,
                    expectedSeriesNameAsc
                );
            });

            await test.step('live channels by server order and name', async () => {
                await openWorkspaceSection(app.mainWindow, 'Live TV');
                await clickCategoryByNameExact(
                    app.mainWindow,
                    liveFixture.categoryName
                );
                await expectVisibleTileTitles(
                    app.mainWindow,
                    expectedServerOrder
                );
                await playFirstLiveTile(app.mainWindow);

                await expectVisibleChannelTitles(
                    app.mainWindow,
                    expectedServerOrder
                );

                await setLiveSortMode(app.mainWindow, 'Name A-Z');
                await expectVisibleChannelTitles(
                    app.mainWindow,
                    expectedAscending
                );

                await setLiveSortMode(app.mainWindow, 'Name Z-A');
                await expectVisibleChannelTitles(
                    app.mainWindow,
                    expectedDescending
                );

                await setLiveSortMode(app.mainWindow, 'Name A-Z');
                await expectChannelPicture(app.mainWindow);
                await openWorkspaceSection(app.mainWindow, 'Movies');
                // The channel goes on in the mini (4b-1): closed, Direct comes
                // back with its tiles.
                await closeDesktopMini(app.mainWindow);
                await openWorkspaceSection(app.mainWindow, 'Live TV');
                await clickCategoryByNameExact(
                    app.mainWindow,
                    liveFixture.categoryName
                );
                // One sort for the tiles and the list (C64 A), kept.
                await expectVisibleTileTitles(
                    app.mainWindow,
                    expectedAscending
                );
                await playFirstLiveTile(app.mainWindow);
                await expectVisibleChannelTitles(
                    app.mainWindow,
                    expectedAscending
                );
            });
        } finally {
            await closeElectronApp(app);
        }
    });

    test('loads more Xtream catalog items on scroll and restores the spot after opening VOD and series details', async ({
        dataDir,
        request,
    }) => {
        await resetMockServers(request, ['xtream']);
        // The 'large' scenario has 200 items per category — more than the
        // initial render window, so scrolling genuinely has to load more.
        const vodFixture = await fetchXtreamVodFixture(
            request,
            largeXtreamCredentials
        );
        const seriesFixture = await fetchXtreamSeriesFixture(
            request,
            largeXtreamCredentials
        );
        const app = await launchElectronApp(dataDir);

        try {
            await addXtreamPortal(app.mainWindow, {
                username: largeXtreamCredentials.username,
                password: largeXtreamCredentials.password,
            });
            await waitForXtreamWorkspaceReady(app.mainWindow);

            await openWorkspaceSection(app.mainWindow, 'Movies');
            await clickCategoryByNameExact(
                app.mainWindow,
                vodFixture.categoryName
            );
            await expectCatalogGridReady(app.mainWindow);
            await expectNoCatalogPaginator(app.mainWindow);

            const vodSearchTitle = await firstVisibleGridTitle(app.mainWindow);
            await expectCatalogGrowsOnScroll(app.mainWindow);

            // In-category search filters the whole list and starts it again
            // — from the list's own field on Xtream's Films (C61 1 B). One
            // title is enough for the page to reach a new list's place (4-11):
            // it fell back to its top, the field going down as one typed.
            await expectCatalogSearchResetsToFirstPage(
                app.mainWindow,
                vodSearchTitle,
                'list'
            );
            await expect
                .poll(() => catalogListFromItsStart(app.mainWindow))
                .toBeLessThan(2);
            await clearCatalogSearch(app.mainWindow, 'list');

            await setPageNeverIdle(app.mainWindow, true);
            await expectDetailRoundTripRestoresScroll(
                app.mainWindow,
                /\/workspace\/xtreams\/[^/]+\/vod\/[^/]+\/[^/]+$/
            );
            await expectBarUpDrawsFewCards(app.mainWindow);
            await expectCardsJoinAtRest(app.mainWindow);

            await openWorkspaceSection(app.mainWindow, 'Series');
            await clickCategoryByNameExact(
                app.mainWindow,
                seriesFixture.categoryName
            );
            await expectCatalogGridReady(app.mainWindow);
            await expectNoCatalogPaginator(app.mainWindow);
            await expectCatalogGrowsOnScroll(app.mainWindow);
            await expectDetailRoundTripRestoresScroll(
                app.mainWindow,
                /\/workspace\/xtreams\/[^/]+\/series\/[^/]+\/[^/]+$/
            );
        } finally {
            await closeElectronApp(app);
        }
    });

    test('Stalker movies and series offer no refinement and no local sorting, append portal pages on scroll and restore the spot after a detail round trip', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(120_000);
        await resetMockServers(request, ['stalker']);
        const vodFixture = await fetchStalkerCategoryFixture(request, 'vod');
        const seriesFixture = await fetchStalkerCategoryFixture(
            request,
            'series'
        );
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;

        try {
            await addStalkerPortal(page);
            await waitForStalkerCatalog(page);

            // C170 a (Hugo, 28 Nov 2026 at 21:44): « Masquer les films vus »
            // left with Affiner. Stalker sorts nothing locally and has no
            // watch status: its header has no list, and nothing to refine.
            // The page is ours since #3306, without a showcase nor the two
            // buttons that never serve a portal.
            await expect(page.locator('h1.catalog-page-title')).toBeVisible();
            await expect(
                page.locator('[data-test-id="catalog-view-toggle"]')
            ).toBeVisible();
            for (const gone of [
                '.refine-action',
                'lib-catalog-hero',
                '[data-test-id="catalog-refresh"]',
                '[data-test-id="catalog-manage-categories"]',
                '[data-test-id="catalog-sort-select"]',
                '[data-test-id="catalog-watch-select"]',
                '[data-test-id="catalog-hide-watched"]',
            ]) {
                await expect(page.locator(gone)).toHaveCount(0);
            }
            await expect(
                page.getByRole('button', { name: 'Sort channels' })
            ).toHaveCount(0);
            await expect(page.getByRole('menuitemcheckbox')).toHaveCount(0);

            await openWorkspaceSection(page, 'Movies');
            await clickCategoryByVisibleName(page, vodFixture.categoryName);
            await expectCatalogGridReady(page);
            await expectNoCatalogPaginator(page);
            const vodSearchTitle = await firstVisibleGridTitle(page);

            await expectStalkerCatalogAppendsOnScroll(page, {
                categoryId: vodFixture.categoryId,
                type: 'vod',
            });
            await expectStalkerCatalogSearchResetsToFirstPage(page, {
                categoryId: vodFixture.categoryId,
                title: vodSearchTitle,
                type: 'vod',
            });
            await clearCatalogSearch(page);
            await expectDetailRoundTripRestoresScroll(
                page,
                undefined,
                vodFixture.totalItems
            );

            await openWorkspaceSection(page, 'Series');
            await expectPathname(page, /\/series$/);
            await expect(page.locator('.refine-action')).toHaveCount(0);
            await clickCategoryByVisibleName(page, seriesFixture.categoryName);
            await expectCatalogGridReady(page);
            await expectNoCatalogPaginator(page);
            await expectStalkerCatalogAppendsOnScroll(page, {
                categoryId: seriesFixture.categoryId,
                type: 'series',
            });
            await expectDetailRoundTripRestoresScroll(
                page,
                undefined,
                seriesFixture.totalItems
            );
        } finally {
            await closeElectronApp(app);
        }
    });
});

const collator = new Intl.Collator(undefined, {
    numeric: true,
    sensitivity: 'base',
});
const visibleComparisonSize = 8;
const xtreamCredentials = {
    username: defaultXtreamUsername,
    password: defaultXtreamPassword,
};
// Mock-server scenario with 200 items per category (see xtream-mock-server
// scenarios.ts) — large enough that the infinite-scroll window must grow.
const largeXtreamCredentials = {
    username: 'large',
    password: 'large',
};

async function setLiveSortMode(
    page: Page,
    label: 'Server order' | 'Name A-Z' | 'Name Z-A'
): Promise<void> {
    await page.getByRole('button', { name: 'Sort channels' }).click();
    await page.getByRole('menuitemradio', { name: label, exact: true }).click();
}

/** The sort list's values, by the names Refine's menu gave them. */
const CONTENT_SORT_MODES = {
    'Date Added (Latest First)': 'date-desc',
    'Date Added (Oldest First)': 'date-asc',
    'Name A-Z': 'name-asc',
    'Name Z-A': 'name-desc',
} as const;

/** Sorts in the toolbar's list: Refine, which held it, left (C170 a). */
async function setContentSortMode(
    page: Page,
    label: keyof typeof CONTENT_SORT_MODES
): Promise<void> {
    await page
        .getByTestId('catalog-sort-select')
        .selectOption(CONTENT_SORT_MODES[label]);
}

async function expectVisibleChannelTitles(
    page: Page,
    expectedTitles: string[]
): Promise<void> {
    await expect
        .poll(async () => {
            const titles = await visibleChannelTitles(page);
            return titles.slice(0, expectedTitles.length);
        })
        .toEqual(expectedTitles);
}

/**
 * A category of Direct keeps its tiles (C63 A, Hugo, 18 Nov 2026 at 12:55);
 * the channel list comes once one of them plays.
 */
const LIVE_TILES = 'app-live-stream-layout mat-card.grid-card--tile';

async function expectVisibleTileTitles(
    page: Page,
    expectedTitles: string[]
): Promise<void> {
    await expect
        .poll(async () => {
            const titles = await page
                .locator(LIVE_TILES)
                .evaluateAll((cards) =>
                    cards.map((card) => card.getAttribute('title') ?? '')
                );
            return uniqueTitles(titles.map((title) => title.trim())).slice(
                0,
                expectedTitles.length
            );
        })
        .toEqual(expectedTitles);
}

async function playFirstLiveTile(page: Page): Promise<void> {
    await page.locator(LIVE_TILES).first().click();
    await expect(
        page
            .locator('app-live-stream-layout .sidebar')
            .getByTestId('channel-item')
            .first()
    ).toBeVisible({ timeout: 20000 });
}

async function expectVisibleGridTitles(
    page: Page,
    expectedTitles: string[]
): Promise<void> {
    await expect
        .poll(async () => {
            const titles = await visibleGridTitles(page);
            return titles.slice(0, expectedTitles.length);
        })
        .toEqual(expectedTitles);
}

async function expectCatalogGridReady(page: Page): Promise<void> {
    await expect(
        page.locator('.category-content-layout mat-card').first()
    ).toBeVisible({
        timeout: 20000,
    });
}

/**
 * Where the list is searched (C61 1 B): its own field on Xtream's Films and
 * Series, where the bar searches the whole account; the bar elsewhere.
 */
type CatalogSearchField = 'list' | 'bar';

async function fillCatalogSearch(
    page: Page,
    term: string,
    field: CatalogSearchField
): Promise<void> {
    await (field === 'list'
        ? fillCatalogListSearch(page, term)
        : fillWorkspaceSearch(page, term));
}

async function expectCatalogSearchResetsToFirstPage(
    page: Page,
    title: string,
    field: CatalogSearchField = 'bar'
): Promise<void> {
    await fillCatalogSearch(page, title, field);
    await expectCatalogSearchQuery(page, title);
    await expectCatalogPageQuery(page, null);
    await expect(catalogGridCardByTitle(page, title).first()).toBeVisible({
        timeout: 20000,
    });
}

async function expectNoCatalogPaginator(page: Page): Promise<void> {
    await expect(
        page.locator('.category-content-header mat-paginator')
    ).toHaveCount(0);
}

function catalogCardCount(page: Page): Promise<number> {
    return page.locator('.category-content-layout mat-card').count();
}

/**
 * How tall the list is. Xtream's Films and Series keep in the page only the
 * rows near the screen (5-FICHE-QUITTEE-LISTE-REVIENT-F3): their cards do not
 * count the titles loaded, their height does.
 */
function catalogListHeight(page: Page): Promise<number> {
    return catalogGrid(page).evaluate(
        (element: HTMLElement) => element.scrollHeight
    );
}

/**
 * Scrolls the catalog grid to its bottom and expects the infinite-scroll
 * window to append more titles: the list grows by a row at least, more than
 * the wheel at its foot. Returns its grown height.
 */
async function expectCatalogGrowsOnScroll(page: Page): Promise<number> {
    const grid = catalogGrid(page);

    await expect(grid).toBeVisible({ timeout: 20000 });
    const heightBefore = await catalogListHeight(page);
    await grid.evaluate((element: HTMLElement) => {
        element.scrollTo({ top: element.scrollHeight });
    });
    await expect
        .poll(() => catalogListHeight(page), { timeout: 20000 })
        .toBeGreaterThan(heightBefore + 100);

    return catalogListHeight(page);
}

/** The category's item total, as the catalog header's subtitle states it. */
async function catalogTotalItems(page: Page): Promise<number> {
    const totalText = await page
        .locator('.category-content-header .category-subtitle')
        .first()
        .textContent();
    return Number(/\d+/.exec(totalText ?? '')?.[0] ?? 0);
}

/**
 * Scrolls the catalog grid to its bottom. While the category still has items
 * to load, the infinite-scroll window must append more cards. The poster grid
 * requests the next page two rows ahead, so a small category (the Stalker
 * mock's 40 items) can already be complete after its first scroll: then every
 * item must be rendered and there is nothing left to append. `expectedTotal`,
 * the size the portal itself reports, keeps the app's own subtitle honest (it
 * drops to the loaded count when an append stalls). Returns the list's height.
 */
async function scrollCatalogToEnd(
    page: Page,
    expectedTotal?: number
): Promise<number> {
    const grid = catalogGrid(page);
    await expect(grid).toBeVisible({ timeout: 20000 });
    const totalItems = await catalogTotalItems(page);
    if (expectedTotal !== undefined) {
        expect(totalItems).toBe(expectedTotal);
    }
    const countBefore = await catalogCardCount(page);
    if (!(totalItems > 0) || countBefore < totalItems) {
        return expectCatalogGrowsOnScroll(page);
    }

    expect(countBefore).toBe(totalItems);
    await grid.evaluate((element: HTMLElement) => {
        element.scrollTo({ top: element.scrollHeight });
    });
    return catalogListHeight(page);
}

/**
 * From a grown, scrolled-down grid: opens a visible (bottom) card's detail,
 * navigates back, and expects both the render window and the scroll offset to
 * be restored instead of landing back at the top of page one.
 */
async function expectDetailRoundTripRestoresScroll(
    page: Page,
    detailPathname?: RegExp,
    expectedTotal?: number
): Promise<void> {
    const grownHeight = await scrollCatalogToEnd(page, expectedTotal);
    await expect.poll(() => getCatalogGridScrollTop(page)).toBeGreaterThan(100);

    // The last card is already in view at the bottom — clicking it does not
    // make Playwright scroll the grid back to the top first.
    await page.locator('.category-content-layout mat-card').last().click();
    if (detailPathname) {
        // Xtream details are routed; Stalker details render inline on the
        // same URL, so callers without a pathname skip the assertion.
        await expectPathname(page, detailPathname);
    }
    await goBackFromDetail(page);

    await expectCatalogGridReady(page);
    await expectCatalogPageQuery(page, null);
    // As many titles as before: with a page of them less, the list would be
    // a third shorter. Rows not drawn again yet count for a guess.
    await expect
        .poll(() => catalogListHeight(page), { timeout: 20000 })
        .toBeGreaterThanOrEqual(grownHeight * 0.9);
    await expect
        .poll(() => getCatalogGridScrollTop(page), { timeout: 20000 })
        .toBeGreaterThan(100);
}

/** What the grid shows, as the browser laid it out. */
function readCatalogRows(page: Page) {
    return catalogGrid(page).evaluate((host: HTMLElement) => {
        const grid = host.querySelector('.grid-list__grid') as HTMLElement;
        const all = Array.from(grid.children) as HTMLElement[];
        const cards = all.filter((node) => node.matches('mat-card'));
        const gap = Number.parseFloat(getComputedStyle(grid).rowGap);
        const middle = all.find((node) => node.style.gridRow);
        const focused = document.activeElement as HTMLElement;
        // Each row's top is the bottom of the one above, a gap lower.
        const tops = Array.from(new Set(all.map((node) => node.offsetTop)));
        tops.sort((a, b) => a - b);
        const holes = tops.slice(1).filter((top, at) => {
            const row = all.filter((node) => node.offsetTop === tops[at]);
            const ends = row.map((node) => node.offsetTop + node.offsetHeight);
            return Math.abs(top - Math.max(...ends) - gap) > 1;
        });
        return {
            height: host.scrollHeight,
            cards: cards.length,
            columns: cards.filter((card) => card.offsetTop === tops[0]).length,
            holes: holes.length,
            spacers: all.length - cards.length,
            keepsFocus: cards.includes(focused),
            parted:
                !!middle &&
                cards[0].offsetTop < middle.offsetTop &&
                middle.offsetTop < focused.offsetTop,
        };
    });
}

/** A page never idle builds no row at rest: the near ones can be looked at. */
function setPageNeverIdle(page: Page, never: boolean): Promise<void> {
    return page.evaluate((busy) => {
        const view = window as unknown as Record<string, unknown>;
        if (busy) view['idleKept'] = window.requestIdleCallback;
        view['requestIdleCallback'] = busy ? undefined : view['idleKept'];
    }, never);
}

/**
 * Back from a sheet, the focus on its card far down the list, the bar dragged
 * to the top: that card's row and one on each side stay with the screen's, a
 * spacer between the two (5-FICHE-QUITTEE-LISTE-REVIENT-F3). Only a browser
 * says where a grid puts it.
 */
async function expectBarUpDrawsFewCards(page: Page): Promise<void> {
    await catalogGrid(page).evaluate((host: HTMLElement) => {
        host.scrollTop = 0;
    });
    await expect
        .poll(async () => {
            const { keepsFocus, parted, holes } = await readCatalogRows(page);
            return { keepsFocus, parted, holes };
        })
        .toEqual({ keepsFocus: true, parted: true, holes: 0 });
    const kept = await readCatalogRows(page);

    // The focus gone, its rows too, and the list is as tall.
    await page.evaluate(() =>
        (document.activeElement as HTMLElement | null)?.blur()
    );
    await expect
        .poll(async () => (await readCatalogRows(page)).cards)
        .toBeLessThan(kept.cards);
    const alone = await readCatalogRows(page);
    expect(kept.cards - alone.cards).toBeLessThanOrEqual(3 * kept.columns);
    expect(Math.abs(kept.height - alone.height)).toBeLessThanOrEqual(1);
}

/**
 * The list left at rest halfway down: every card joins it, above and below,
 * so that the wheel builds none, and what the screen shows does not move.
 * Off the screen they are skipped again, as tall as they were laid out: only
 * a browser remembers a card's size.
 */
async function expectCardsJoinAtRest(page: Page): Promise<void> {
    const grid = catalogGrid(page);
    const topOfShown = () =>
        grid.evaluate(
            (host: HTMLElement) =>
                host.querySelector('#shown-card')?.getBoundingClientRect().top
        );
    await grid.evaluate((host: HTMLElement) => {
        host.scrollTop = host.scrollHeight / 2;
    });
    await expect
        .poll(() =>
            grid.evaluate((host: HTMLElement) => {
                const { top, bottom } = host.getBoundingClientRect();
                const cards = Array.from(host.querySelectorAll('mat-card'));
                const shown = cards.find((card) => {
                    const box = card.getBoundingClientRect();
                    return box.top > top && box.top < bottom;
                });
                if (shown) shown.id = 'shown-card';
                return !!shown;
            })
        )
        .toBe(true);
    const before = await topOfShown();
    expect((await readCatalogRows(page)).spacers).toBeGreaterThan(0);

    // Idle again, it is asked for once other rows are due: two, lower down.
    const moveBy = (px: number) =>
        grid.evaluate((host: HTMLElement, by) => {
            host.scrollTop += by;
        }, px);
    await setPageNeverIdle(page, false);
    await moveBy(600);
    await expect
        .poll(
            async () => {
                const { spacers, holes } = await readCatalogRows(page);
                return { spacers, holes };
            },
            { timeout: 20000 }
        )
        .toEqual({ spacers: 0, holes: 0 });
    await expect
        .poll(() =>
            grid.evaluate((host: HTMLElement) => {
                const cards = Array.from(host.querySelectorAll('mat-card'));
                return cards.filter(
                    (card) =>
                        getComputedStyle(card).contentVisibility !== 'auto'
                ).length;
            })
        )
        .toBe(0);
    const [skipped, laidOut] = await grid.evaluate((host: HTMLElement) => {
        const cards = Array.from(
            host.querySelectorAll<HTMLElement>('mat-card')
        );
        const layOut = (value: string) => {
            for (const card of cards) card.style.contentVisibility = value;
            return host.scrollHeight;
        };
        const before = host.scrollHeight;
        const whole = layOut('visible');
        layOut('');
        return [before, whole];
    });
    expect(Math.abs(skipped - laidOut)).toBeLessThanOrEqual(1);
    await moveBy(-600);
    expect(Math.abs(Number(await topOfShown()) - Number(before))).toBeLessThan(
        2
    );
}

/**
 * Proves the Stalker grid accumulates portal pages: either the measured
 * auto-fill already fetched past page one, or scrolling to the bottom does.
 * Portal pages hold 14 items, so any larger count means appends happened.
 */
async function expectStalkerCatalogAppendsOnScroll(
    page: Page,
    options: { categoryId: string; type: 'series' | 'vod' }
): Promise<void> {
    const grid = catalogGrid(page);
    await expect(grid).toBeVisible({ timeout: 20000 });

    const totalItems = await catalogTotalItems(page);
    const countBefore = await catalogCardCount(page);
    if (countBefore < totalItems) {
        await grid.evaluate((element: HTMLElement) => {
            element.scrollTo({ top: element.scrollHeight });
        });
        await expect
            .poll(() => catalogCardCount(page), { timeout: 20000 })
            .toBeGreaterThan(countBefore);
    }

    await waitForPortalDebugEvent(page, {
        provider: 'stalker',
        operation: 'get_ordered_list',
        predicate: (event) => {
            const requestPayload = event.request as {
                params?: Record<string, string | number>;
            };

            return (
                requestPayload.params?.['type'] === options.type &&
                String(requestPayload.params?.['category']) ===
                    options.categoryId &&
                Number(requestPayload.params?.['p'] ?? 0) >= 2
            );
        },
    });
    expect(await catalogCardCount(page)).toBeGreaterThan(14);
}

async function expectStalkerCatalogSearchResetsToFirstPage(
    page: Page,
    options: { categoryId: string; title: string; type: 'series' | 'vod' }
): Promise<void> {
    await expectCatalogSearchResetsToFirstPage(page, options.title);
    await waitForPortalDebugEvent(page, {
        provider: 'stalker',
        operation: 'get_ordered_list',
        predicate: (event) => {
            const requestPayload = event.request as {
                params?: Record<string, string | number>;
            };

            return (
                requestPayload.params?.['type'] === options.type &&
                String(requestPayload.params?.['category']) ===
                    options.categoryId &&
                requestPayload.params?.['search'] === options.title &&
                String(requestPayload.params?.['p']) === '1'
            );
        },
    });
}

async function clearCatalogSearch(
    page: Page,
    field: CatalogSearchField = 'bar'
): Promise<void> {
    await fillCatalogSearch(page, '', field);
    await expectCatalogSearchQuery(page, null);
    await expectCatalogPageQuery(page, null);
}

async function expectCatalogPageQuery(
    page: Page,
    expectedPage: string | null
): Promise<void> {
    await expect
        .poll(() => new URL(page.url()).searchParams.get('page'))
        .toBe(expectedPage);
}

async function expectCatalogSearchQuery(
    page: Page,
    expectedSearch: string | null
): Promise<void> {
    await expect
        .poll(() => new URL(page.url()).searchParams.get('q'))
        .toBe(expectedSearch);
}

async function firstVisibleGridTitle(page: Page): Promise<string> {
    // Category selection updates before its response replaces the old grid.
    // Unlike allInnerTexts(), this waits through that empty transition.
    const title = page
        .locator('.category-content-layout mat-card .title')
        .first();
    await expect(title).toBeVisible({ timeout: 20000 });
    // Its box may be there before its words: read once, they were empty one
    // night, and the test searched for nothing.
    let words = '';
    await expect
        .poll(async () => (words = (await title.innerText()).trim()), {
            timeout: 20000,
        })
        .not.toBe('');
    return words;
}

async function goBackFromDetail(page: Page): Promise<void> {
    // Return to the list: the header's Back is route-level in browse and
    // watch alike (closing the player is the bar's own Close button).
    const backButton = page.getByTestId('workspace-header-back');

    await expect(backButton).toBeVisible({ timeout: 20000 });
    try {
        await backButton.click({ timeout: 5000 });
    } catch {
        await backButton.evaluate((button: HTMLButtonElement) =>
            button.click()
        );
    }
}

async function clickCategoryByVisibleName(
    page: Page,
    categoryName: string
): Promise<void> {
    const category = page
        .locator('app-workspace-context-panel .category-item:visible')
        .filter({
            has: page.locator('.nav-item-label', {
                hasText: new RegExp(`^\\s*${escapeRegex(categoryName)}\\s*$`),
            }),
        })
        .first();

    await expect(category).toBeVisible({ timeout: 20000 });
    await category.click();
    await expect.poll(() => category.getAttribute('aria-current')).toBe('true');
}

function catalogGrid(page: Page) {
    return page.locator('app-category-content-view app-grid-list').first();
}

function catalogGridCardByTitle(page: Page, title: string) {
    return page.locator('.category-content-layout mat-card').filter({
        has: page.locator('.title', {
            hasText: new RegExp(`^\\s*${escapeRegex(title)}\\s*$`),
        }),
    });
}

async function getCatalogGridScrollTop(page: Page): Promise<number> {
    return catalogGrid(page).evaluate((element: HTMLElement) =>
        Math.round(element.scrollTop)
    );
}

/**
 * How far the page is, either way, from where a new list starts (4-11): the
 * lead gone under the bar, the first row right under the toolbar held there.
 */
async function catalogListFromItsStart(page: Page): Promise<number> {
    return catalogGrid(page).evaluate((grid: HTMLElement) => {
        const lead = grid.querySelector(
            '[data-test-id="catalog-showcase-lead"]'
        );
        const toolbar = grid.querySelector('.catalog-showcase-header');
        if (!lead || !toolbar) return Infinity;
        const line =
            grid.getBoundingClientRect().top +
            parseFloat(getComputedStyle(toolbar).top);
        return Math.abs(lead.getBoundingClientRect().bottom - line);
    });
}

function escapeRegex(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

async function visibleChannelTitles(page: Page): Promise<string[]> {
    return page
        .locator('[data-test-id="channel-item"] .channel-name')
        .allInnerTexts()
        .then((titles: string[]) =>
            uniqueTitles(titles.map((title) => title.trim()))
        );
}

async function visibleGridTitles(page: Page): Promise<string[]> {
    return page
        .locator('.category-content-layout mat-card .title')
        .allInnerTexts()
        .then((titles: string[]) =>
            uniqueTitles(titles.map((title) => title.trim()))
        );
}

function uniqueTitles(titles: string[]): string[] {
    const seen = new Set<string>();

    return titles.filter((title) => {
        if (seen.has(title)) {
            return false;
        }

        seen.add(title);
        return true;
    });
}
