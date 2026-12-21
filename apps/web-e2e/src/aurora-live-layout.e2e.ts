import { expect, test } from './fixtures';
import { configureMockProviderBackend } from './provider-target-route';
import { createPwaMockIdentity } from './pwa-mock-state';
import {
    addXtreamPortal,
    interceptXtreamRequests,
} from './xtream-series-playback.fixture';

test.use({ serviceWorkers: 'block', testIdAttribute: 'data-test-id' });

/**
 * The old Direct's layout, its categories open (`notes/ecrans-ancien/
 * direct.md` « L'agencement » and « Les styles du navigateur »; the capture
 * 125224): the column, its 7px handle, then the body (`.catMain`) 20px clear
 * of it, its toolbar and grid alike; the grid's 16px scrollbar by the tiles,
 * its right edge level with the toolbar's count, not at the window's edge.
 * The tiles keep the room their focus ring and their hover lift need.
 * They started at the handle and the scrollbar, 10px and thin, sat at the
 * window's edge (24 Nov 2026, the exe of 14:38).
 */
test('@xtream Direct sets its toolbar and tiles 20px clear of the handle, the scrollbar by the tiles', async ({
    page,
}, testInfo) => {
    // Its own account (user1's catalog): resetting the shared user1 here
    // regenerated it under parallel tests that had read it (26 Nov 2026).
    const { username, password } = createPwaMockIdentity(
        testInfo.parallelIndex
    );
    await configureMockProviderBackend(page);
    await page.setViewportSize({ width: 1600, height: 900 });
    await page.goto('/');
    await interceptXtreamRequests(page);
    await addXtreamPortal(page, { username, password });
    await page.goto(page.url().replace(/\/vod.*$/, '/live'));

    const category = page.locator('.context-panel .category-item').first();
    await category.click();
    const grid = page.locator('#live-channel-tiles');
    const tiles = grid.locator('mat-card.grid-card--tile');
    await expect(tiles.first()).toBeVisible();
    await expect(
        page.locator('.live-all-items-content--showcase')
    ).toBeVisible();

    // The keyboard's way in (C63 A), so the tile shows its focus ring. The
    // category's tiles replace « Tout »'s: a tile focused before they land
    // goes with them, so the arrow is pressed again until one keeps it.
    await expect(category).toHaveClass(/selected|active/);
    await expect(async () => {
        await category.press('ArrowRight');
        await expect(tiles.first()).toBeFocused({ timeout: 1000 });
    }).toPass();

    const layout = await page.evaluate(() => {
        const box = (selector: string) => {
            const element = document.querySelector(selector);
            if (!element) throw new Error(`Missing ${selector}`);
            return element.getBoundingClientRect();
        };
        const grid = document.querySelector<HTMLElement>('#live-channel-tiles');
        if (!grid) throw new Error('Missing the grid');
        const cards = [
            ...grid.querySelectorAll('mat-card.grid-card--tile'),
        ].map((card) => card.getBoundingClientRect());
        const firstRow = cards.filter(
            (card) => Math.round(card.top) === Math.round(cards[0].top)
        );
        const focused = getComputedStyle(document.activeElement as Element);
        const gridBox = grid.getBoundingClientRect();
        return {
            handleRight: box('.context-panel--showcase .resize-handle').right,
            toolbarLeft: box('app-live-showcase-toolbar.live-showcase-toolbar')
                .left,
            countRight: box('[data-test-id="live-result-count"]').right,
            gridTop: gridBox.top,
            gridRight: gridBox.right,
            // Where the grid clips: its padding box, the scrollbar left out.
            clipRight: gridBox.left + grid.clientLeft + grid.clientWidth,
            scrollbar: grid.offsetWidth - grid.clientWidth,
            firstLeft: cards[0].left,
            firstTop: cards[0].top,
            rowRight: firstRow[firstRow.length - 1].right,
            ring:
                focused.outlineStyle === 'none'
                    ? 0
                    : parseFloat(focused.outlineWidth) +
                      parseFloat(focused.outlineOffset),
        };
    });
    await page.screenshot({
        path: testInfo.outputPath('direct-mise-en-page.png'),
    });

    // 20px clear of the handle, the toolbar and the first tile alike.
    expect(Math.round(layout.toolbarLeft - layout.handleRight)).toBe(20);
    expect(Math.round(layout.firstLeft - layout.toolbarLeft)).toBe(0);

    // The old 16px scrollbar, its right edge level with the count's.
    expect(layout.scrollbar).toBe(16);
    expect(Math.round(layout.gridRight - layout.countRight)).toBe(0);

    // By the tiles: the ring's room and 1px, give or take the grid's
    // rounding of its columns (1/64px each); and the ring (and a hovered
    // tile, lifted 2px) never cut.
    expect(layout.ring).toBeGreaterThan(0);
    expect(layout.clipRight - layout.rowRight).toBeGreaterThanOrEqual(
        layout.ring
    );
    expect(layout.clipRight - layout.rowRight).toBeLessThanOrEqual(
        layout.ring + 2
    );
    expect(layout.firstTop - 2 - layout.ring).toBeGreaterThanOrEqual(
        layout.gridTop
    );
});
