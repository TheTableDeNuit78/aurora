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
    expect(await postersLeftBehind(cards, image)).toEqual([]);
    await expect.poll(ownPosters, { timeout: 30_000 }).toEqual([]);
}

test.describe('Films and Series: a sort never leaves a poster behind (#10)', () => {
    test('each card shows its own poster after a sort, as cards, as rows, and in Series', async ({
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

            // Films, as cards.
            await page.getByTestId('bar-tab-movies').click();
            await expect(page).toHaveURL(/\/vod/);
            const cards = page.locator(
                'app-grid-list.category-content-grid--showcase mat-card'
            );
            await expect(cards.first()).toBeVisible({ timeout: 30_000 });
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
        } finally {
            await closeElectronApp(app);
        }
    });
});
