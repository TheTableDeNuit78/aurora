import type { APIRequestContext, Locator, Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronApp,
    defaultXtreamPassword,
    defaultXtreamUsername,
    expect,
    launchElectronApp,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
    xtreamMockServer,
} from './electron-test-fixtures';

// ---------------------------------------------------------------------------
// C61 2 B (Hugo, 18 Nov 2026 at 12:55: « C61 1 B /2 B /3 A »): the old
// toolbar's grid / list pill (`films.md` § 2.2 point 5, § 5.4) and its list
// row (`CatalogRow`, § 4, § 6 bis: 56px high, 8px apart, the 34 × 46 cover,
// the name as served, the year, « ★ 7.3 », the star) — Films and Series apart.
// ---------------------------------------------------------------------------

async function box(locator: Locator) {
    const found = await locator.boundingBox();
    expect(found).not.toBeNull();
    return found as NonNullable<typeof found>;
}

// ---------------------------------------------------------------------------
// #10 (19 Nov 2026, the defect C64 A found on Direct's tiles): on PC the
// catalog grid follows its cards by place (`grid-window.controller.ts`, the
// window is TV-only), so after a sort a card kept its <img> and Chrome kept
// painting the previous film's poster under the new title until the new one
// loaded. Each <img> on screen remembers its poster before the sort: one still
// there after it must show the same poster — Films as cards, then as rows,
// then Series.
// ---------------------------------------------------------------------------

type PosterLeft = { title: string; before: string; now: string };

async function titles(cards: Locator, count = 12): Promise<string[]> {
    const all = await cards.evaluateAll((list) =>
        list.map((card) => card.getAttribute('title') ?? '')
    );
    return all.slice(0, count);
}

/** Marks each loaded poster with its URL; returns how many were marked. */
async function markPosters(cards: Locator, image: string): Promise<number> {
    return cards.evaluateAll((list, selector) => {
        let marked = 0;
        for (const card of list) {
            const img = card.querySelector<HTMLImageElement>(selector);
            if (img?.currentSrc) {
                img.dataset['before'] = img.currentSrc;
                marked++;
            }
        }
        return marked;
    }, image);
}

/** The marked <img> that now carry another poster than before the sort. */
async function postersLeftBehind(
    cards: Locator,
    image: string
): Promise<PosterLeft[]> {
    return cards.evaluateAll((list, selector) => {
        const left: PosterLeft[] = [];
        for (const card of list) {
            const img = card.querySelector<HTMLImageElement>(selector);
            const before = img?.dataset['before'];
            if (img && before && before !== img.getAttribute('src')) {
                left.push({
                    title: card.getAttribute('title') ?? '',
                    before,
                    now: img.getAttribute('src') ?? '',
                });
            }
        }
        return left;
    }, image);
}

/**
 * The first cards on screen whose poster is not yet its own title's (the
 * mock's seed), loaded and painted: a poster still loading counts, so the
 * check can never pass on empty cards. Only the cards on screen: the posters
 * are `loading="lazy"`, one below the fold waits for the scroll.
 */
async function postersNotOwn(
    cards: Locator,
    image: string,
    seed: string,
    idByName: ReadonlyMap<string, number>
): Promise<string[]> {
    const shown = await cards.evaluateAll(
        (list, selector) =>
            list
                .filter((card) => {
                    const box = card.getBoundingClientRect();
                    return box.bottom > 0 && box.top < window.innerHeight;
                })
                .slice(0, 6)
                .map((card) => {
                    const img = card.querySelector<HTMLImageElement>(selector);
                    const src =
                        img && img.complete && img.naturalWidth > 0
                            ? img.currentSrc
                            : '';
                    return [card.getAttribute('title') ?? '', src];
                }),
        image
    );
    if (shown.length < 3) return [`only ${shown.length} card(s) on screen`];
    return shown
        .filter(([title, src]) => {
            const id = idByName.get(title);
            return id === undefined || !src.includes(`/${seed}-${id}/`);
        })
        .map(([title, src]) => `${title} → ${src || '(not loaded)'}`);
}

async function mockIds(
    request: APIRequestContext,
    action: 'get_vod_streams' | 'get_series',
    idKey: 'stream_id' | 'series_id'
): Promise<Map<string, number>> {
    const response = await request.get(`${xtreamMockServer}/player_api.php`, {
        params: {
            username: defaultXtreamUsername,
            password: defaultXtreamPassword,
            action,
        },
    });
    const list = (await response.json()) as Record<string, unknown>[];
    return new Map(
        list.map((item) => [String(item['name']), Number(item[idKey])])
    );
}

/**
 * Sorts by `mode`, waits for the new order, and checks that no <img> kept on
 * screen changed poster; then that each card ends on its own poster, loaded.
 */
async function sortKeepsPosters(
    page: Page,
    cards: Locator,
    mode: 'name-asc' | 'name-desc',
    image: string,
    seed: string,
    idByName: ReadonlyMap<string, number>
): Promise<void> {
    const ownPosters = () => postersNotOwn(cards, image, seed, idByName);
    await expect.poll(ownPosters, { timeout: 30_000 }).toEqual([]);
    const before = await titles(cards);
    await expect.poll(() => markPosters(cards, image)).toBeGreaterThan(3);
    await page.getByTestId('catalog-sort-select').selectOption(mode);
    await expect.poll(() => titles(cards)).not.toEqual(before);
    // read once: a retry would wait the previous film's poster out
    expect(await postersLeftBehind(cards, image)).toEqual([]);
    await expect.poll(ownPosters, { timeout: 30_000 }).toEqual([]);
}

// ---------------------------------------------------------------------------
// 5-MOLETTE-FILMS-1RE-DESCENTE-CARTE-F8 (26 Dec 2026): at rest, the posters of
// Films are drawn ahead over the whole page, too faint to see, where the real
// cards are (`poster-places.ts`). A copy of the last drawing is kept on the
// page, as if it never ended: the wheel must still move the list.
// ---------------------------------------------------------------------------

const DRAWING = 'body > div[aria-hidden="true"][style*="z-index: 2147483647"]';
const KEPT_DRAWING = 'body > [data-kept-drawing]';

/** From now on, the page keeps a copy of each drawing at the cards' places. */
async function keepLastDrawing(page: Page): Promise<void> {
    await page.evaluate((drawing) => {
        let kept: Element | undefined;
        new MutationObserver((changes) => {
            for (const { addedNodes } of changes)
                for (const node of Array.from(addedNodes)) {
                    if (!(node instanceof HTMLElement) || node === kept)
                        continue;
                    // One place alone: drawn anywhere, no list was seen yet,
                    // or a piece in the corner, the last ones drawn (a logo).
                    const places = new Set(
                        Array.from(
                            node.querySelectorAll<HTMLElement>(':scope > div'),
                            (card) => card.style.left
                        )
                    );
                    if (!node.matches(drawing) || places.size < 2) continue;
                    kept?.remove();
                    kept = node.cloneNode(true) as HTMLElement;
                    kept.setAttribute('data-kept-drawing', '');
                    document.body.append(kept);
                }
        }).observe(document.body, { childList: true });
    }, DRAWING);
}

/** Where the columns are, to the hundredth of a pixel. */
const columns = (cards: Locator): Promise<string[]> =>
    cards.evaluateAll((list) => {
        const places = list.map((card) => {
            const { left, width } = card.getBoundingClientRect();
            return `${left.toFixed(2)}+${width.toFixed(2)}`;
        });
        return Array.from(new Set(places));
    });

async function wheelGoesThroughTheDrawing(
    page: Page,
    cards: Locator
): Promise<void> {
    const drawn = page.locator(`${KEPT_DRAWING} > div`);
    const real = cards.locator('.card-thumbnail-container');
    await expect
        .poll(
            async () => {
                const [ahead, list] = [
                    (await columns(drawn)).join(),
                    (await columns(real)).join(),
                ];
                return ahead && ahead === list ? 'the same' : [ahead, list];
            },
            { timeout: 60_000 }
        )
        .toBe('the same');
    const top = () =>
        cards
            .first()
            .evaluate((card) => Math.round(card.getBoundingClientRect().top));
    const before = await top();
    await page.mouse.move(800, 850);
    await page.mouse.wheel(0, 300);
    await expect(page.locator(KEPT_DRAWING)).toBeAttached();
    await expect.poll(top).toBeLessThan(before - 100);
    await page.mouse.wheel(0, -900);
    await expect.poll(top).toBe(before);
}

test.describe('The list view of Films and Series (C61 2 B)', () => {
    test('lays Films out in rows from the pill, Series apart, a row opening its film; no sort leaves a poster behind (#10)', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(240_000);
        await resetMockServers(request, ['xtream']);
        const films = await mockIds(request, 'get_vod_streams', 'stream_id');
        const series = await mockIds(request, 'get_series', 'series_id');
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        try {
            await page.setViewportSize({ width: 1600, height: 900 });
            await addXtreamPortal(page);
            await waitForXtreamWorkspaceReady(page);
            await keepLastDrawing(page);
            await page.getByTestId('bar-tab-movies').click();
            await expect(page).toHaveURL(/\/vod/);

            const grid = page.locator(
                'app-grid-list.category-content-grid--showcase'
            );
            const cards = grid.locator('mat-card');
            await expect(cards.first()).toBeVisible({ timeout: 30_000 });
            await wheelGoesThroughTheDrawing(page, cards);
            const pillGrid = page.getByTestId('catalog-view-grid');
            const pillList = page.getByTestId('catalog-view-list');
            await expect(pillGrid).toHaveAttribute('aria-pressed', 'true');
            // The e2e app speaks English: « Vue grille », « Vue liste » in French.
            await expect(pillGrid).toHaveAttribute('aria-label', 'Grid view');
            await expect(pillList).toHaveAttribute('aria-label', 'List view');

            // In the old order: after « Catégories », before « Masquer les vus ».
            const categoriesBox = await box(
                page.getByTestId('catalog-manage-categories')
            );
            const pill = page.getByTestId('catalog-view-toggle');
            const pillBox = await box(pill);
            expect(pillBox.x).toBeGreaterThan(categoriesBox.x);
            expect(
                await pill.evaluate((element) => {
                    const style = getComputedStyle(element);
                    return [style.paddingTop, style.borderTopLeftRadius];
                })
            ).toEqual(['4px', '999px']);

            await pillList.click();
            await expect(pillList).toHaveAttribute('aria-pressed', 'true');
            // The chosen one in the old `--accent-texte` (#957bff), bolder.
            expect(
                await pillList.evaluate((element) => {
                    const style = getComputedStyle(element);
                    return [style.color, style.fontWeight];
                })
            ).toEqual(['rgb(149, 123, 255)', '600']);
            await expect(grid).toHaveClass(/grid-list--rows/);
            const first = cards.first();
            const second = cards.nth(1);
            await expect(first).toHaveClass(/grid-card--row/);

            // One column, 56px rows 8px apart, the 34 × 46 cover.
            const firstBox = await box(first);
            const secondBox = await box(second);
            const gridBox = await box(grid.locator('.grid-list__grid'));
            expect(Math.round(firstBox.height)).toBe(56);
            expect(
                Math.abs(firstBox.width - gridBox.width)
            ).toBeLessThanOrEqual(1);
            expect(
                Math.round(secondBox.y - (firstBox.y + firstBox.height))
            ).toBe(8);
            const thumb = await box(first.locator('.grid-row-thumb'));
            expect([Math.round(thumb.width), Math.round(thumb.height)]).toEqual(
                [34, 46]
            );
            // The name, on one line, as the provider wrote it, in the old
            // page's 14px.
            const name = first.locator('.grid-row-name');
            await expect(name).toHaveText(
                (await first.getAttribute('title')) ?? ''
            );
            expect(
                await name.evaluate((element) => {
                    const style = getComputedStyle(element);
                    return [style.whiteSpace, style.fontSize];
                })
            ).toEqual(['nowrap', '14px']);

            // The row's star: on hover, and a click stars without opening.
            await first.hover();
            const star = first.locator(
                '.grid-row-end [data-test-id="grid-card-fav"]'
            );
            await expect
                .poll(() =>
                    star.evaluate(
                        (element) => getComputedStyle(element).opacity
                    )
                )
                .toBe('1');
            const listUrl = page.url();
            await star.click();
            await expect(star).toHaveAttribute('aria-pressed', 'true');
            expect(page.url()).toBe(listUrl);

            // Series keeps its grid; Films finds its rows again.
            await page.getByTestId('bar-tab-series').click();
            await expect(page).toHaveURL(/\/series/);
            await expect(cards.first()).toBeVisible({ timeout: 30_000 });
            await expect(cards.first()).not.toHaveClass(/grid-card--row/);
            await expect(pillGrid).toHaveAttribute('aria-pressed', 'true');

            await page.getByTestId('bar-tab-movies').click();
            await expect(page).toHaveURL(/\/vod/);
            await expect(cards.first()).toHaveClass(/grid-card--row/, {
                timeout: 30_000,
            });

            // A row opens its film, as a card does.
            await cards.nth(1).locator('.grid-row-name').click();
            await expect(page).not.toHaveURL(listUrl, { timeout: 20_000 });

            // #10: back to the list, as cards again, then the sorts.
            await page.goBack();
            await expect(cards.first()).toHaveClass(/grid-card--row/, {
                timeout: 30_000,
            });
            await pillGrid.click();
            await expect(cards.first()).not.toHaveClass(/grid-card--row/);
            await test.step('a sort of Films, as cards then as rows, and of Series', async () => {
                const poster = 'img.stream-icon';
                await sortKeepsPosters(
                    page,
                    cards,
                    'name-asc',
                    poster,
                    'vod',
                    films
                );
                await page.screenshot({
                    path: test.info().outputPath('films-tri-a-z.png'),
                });

                // Films, as rows (C61 2 B): the cover of each row.
                await page.getByTestId('catalog-view-list').click();
                await expect(cards.first()).toHaveClass(/grid-card--row/);
                const cover = '.grid-row-thumb img';
                await sortKeepsPosters(
                    page,
                    cards,
                    'name-desc',
                    cover,
                    'vod',
                    films
                );
                await page.screenshot({
                    path: test.info().outputPath('films-liste-tri-z-a.png'),
                });

                // Series, as cards.
                await page.getByTestId('bar-tab-series').click();
                await expect(page).toHaveURL(/\/series/);
                await expect(cards.first()).toBeVisible({ timeout: 30_000 });
                await expect(cards.first()).not.toHaveClass(/grid-card--row/);
                await sortKeepsPosters(
                    page,
                    cards,
                    'name-asc',
                    poster,
                    'series',
                    series
                );
                await page.screenshot({
                    path: test.info().outputPath('series-tri-a-z.png'),
                });
            });
        } finally {
            await closeElectronApp(app);
        }
    });
});
