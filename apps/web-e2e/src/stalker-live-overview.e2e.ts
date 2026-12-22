import type { Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import axe from 'axe-core';
import { expectNavigationFocus } from './navigation-focus.fixture';
import { pressTab } from './e2e-helpers';
import { configureMockProviderBackend } from './provider-target-route';
import {
    addStalkerPortal,
    interceptStalkerRequests,
} from './stalker-portal.fixture';

test.use({ serviceWorkers: 'block' });

/**
 * The page's floating way back against its title, and the page's width, read
 * after a push sideways. The page's halos run 40px past its right edge: while
 * it only hid them, a click retried under the start screen (Playwright brings
 * its target into view) slid the page by those 40px, for good, the title under
 * the button (GitHub's run 32, 22 Dec 2026).
 */
function headerGeometry() {
    const button = document.querySelector(
        '.content-container > .sidebar-restore'
    );
    const title = document.querySelector('[data-test-id="live-page-title"]');
    const content = title?.closest('.live-all-items-content');
    if (!button || !title || !content)
        throw new Error('Overview header controls are missing');
    content.scrollLeft = 100;
    const b = button.getBoundingClientRect();
    const text = document.createRange();
    text.selectNodeContents(title);
    const t = text.getBoundingClientRect();
    return {
        overlaps:
            b.left < t.right &&
            t.left < b.right &&
            b.top < t.bottom &&
            t.top < b.bottom,
        overflows: document.documentElement.scrollWidth > innerWidth,
    };
}

/** Direct's own channels on a portal: its tiles, and the list view's rows. */
function channelsOf(overview: Locator) {
    return {
        tiles: overview.locator('mat-card.grid-card--tile'),
        rows: overview.locator('mat-card.grid-card--row'),
    };
}

/** axe's findings on the page (its source already in it). */
function overviewViolations(page: Page) {
    return page.evaluate(async () => {
        const engine = (
            window as typeof window & { axe: typeof import('axe-core') }
        ).axe;
        return (await engine.run('app-stalker-itv-all-items')).violations;
    });
}

/**
 * None of them. A tile still fading in is judged on its half-way colours, and
 * one pass of axe can outlast the default 5 s under load: hence its own time.
 */
async function expectNoOverviewViolation(page: Page): Promise<void> {
    await expect
        .poll(() => overviewViolations(page), { timeout: 20_000 })
        .toEqual([]);
}

/**
 * The app's start, « Preparing your library » (AppComponent's
 * `app-startup-status`), holds the shortcuts until its route and the sources
 * are up: Ctrl+K is lost under it. Eight workers fetching the dev server's
 * modules at once kept it up 27 to 28 s after the goto (the ten traces of
 * the 2's rejeu, 16 Dec 2026 at 05:30) — past the palette's 20 s and the
 * beforeEach's 30 s; in series it leaves within a few seconds. Its own
 * budget, added to the test's, never taken from it.
 */
const STARTUP_MS = 60_000;

async function waitForStartup(page: Page): Promise<void> {
    // The status is drawn with AppComponent, before the route: attached, it
    // shows until the start is over.
    await page
        .locator('app-startup-status')
        .waitFor({ state: 'attached', timeout: STARTUP_MS });
    await expect(page.locator('app-startup-status > section')).toHaveCount(0, {
        timeout: STARTUP_MS,
    });
}

/**
 * The folded « Live Categories » column, back on a wide window from the
 * phone's: the drawer gave it the whole width (max-width 640px,
 * workspace-shell-context-sidebar.component.scss:202-206), and it folds back
 * to 0 over its 180 ms width transition (:37-43) — the column shows again,
 * then slides away, the grid moving about 200 px with it (the app's
 * 3R-COLONNE-CACHEE-REVIENT-EN-ELARGISSANT-F5). A hover aimed meanwhile
 * found the first card still while the column stood, then landed on the
 * second once it slid: the first never took its hover colour (the traces
 * of the 2's rejeu, 16 Dec 2026 at 04:55 and 05:33, red 2 in 6 under eight
 * workers on master). Read until it stands folded: 0 px wide, no
 * transition left on it (getAnimations() flushes the style, so a transition
 * about to start is already counted).
 */
async function waitForFoldedColumn(page: Page): Promise<void> {
    const column = page.locator(
        'app-workspace-shell-context-sidebar .context-panel--collapsed'
    );
    await expect
        .poll(() =>
            column.evaluate(
                (panel) =>
                    panel.getAnimations().length === 0 &&
                    getComputedStyle(panel).width === '0px'
            )
        )
        .toBe(true);
}

test.beforeEach(async ({ page }, testInfo) => {
    testInfo.setTimeout(testInfo.timeout + STARTUP_MS);
    await configureMockProviderBackend(page);
    await interceptStalkerRequests(page);
    await page.goto('/');
    await waitForStartup(page);
    await addStalkerPortal(page, {
        name: 'Live overview',
        mac: '00:1A:79:00:00:07',
    });
});

test('@stalker @epg overview: its loading keeps the tiles’ places, its programmes are shared between grid and list, its order and stars are kept, and the category’s column reaches the divider', async ({
    page,
    browserName,
}, testInfo) => {
    // Two page.reload() below restart the whole app: 60 s more for each, and
    // 60 s for the walk, than the budget the beforeEach left (its default 30 s
    // and the first start's), never less than it.
    test.setTimeout(test.info().timeout + 180_000);
    // The portal's programmes change on the hour: at ten past, the one read
    // first is still on at every later look (red at 21:00 on 23 Nov 2026).
    const tenPast = new Date();
    tenPast.setMinutes(10, 0, 0);
    await page.clock.install({ time: tenPast });
    let bulkRequests = 0;
    page.on('request', (request) => {
        if (request.url().includes('action=get_epg_info')) bulkRequests++;
    });
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route('**/localhost:3000/stalker**', async (route) => {
        if (
            new URL(route.request().url()).searchParams.get('action') ===
            'get_all_channels'
        )
            await held;
        await route.fallback();
    });

    await test.step('loading keeps the tiles’ places, says how far it is, and respects reduced motion', async () => {
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await page.getByRole('link', { name: /live|itv/i }).click();
        const overview = page.locator('app-stalker-itv-all-items');
        const waiting = overview.locator('.grid-skeleton-card').first();
        await expect(waiting).toBeVisible();
        await expect(waiting).toHaveCSS('height', '78px');
        await expect(waiting).toHaveCSS('border-top-left-radius', '14px');
        await expect
            .poll(() =>
                waiting
                    .locator('.grid-skeleton-thumb')
                    .evaluate(
                        (e) => getComputedStyle(e, '::after').animationName
                    )
            )
            .toBe('none');
        // What it waits for, in words; no toolbar over tiles that are not there.
        await expect(overview.getByRole('status')).toContainText(
            'Loading full channel list'
        );
        await expect(overview.locator('app-live-showcase-toolbar')).toHaveCount(
            0
        );
        const width = () =>
            overview
                .locator('.grid-skeleton-card, mat-card')
                .first()
                .evaluate((e) => e.getBoundingClientRect().width);
        const before = await width();
        release();
        const card = overview.locator('mat-card.grid-card--tile').first();
        await expect(card).toBeVisible();
        await expect(card).toHaveCSS('height', '78px');
        expect(Math.abs((await width()) - before)).toBeLessThanOrEqual(2);
        // The wait's words go; the toolbar's own status, its count, stays.
        await expect(
            overview
                .getByRole('status')
                .filter({ hasText: 'Loading full channel list' })
        ).toHaveCount(0);
        await expect(
            overview.locator('app-live-showcase-toolbar')
        ).toBeVisible();
        await page.emulateMedia({ reducedMotion: null });
    });

    await test.step('the programmes load before category selection and are shared between grid and list', async () => {
        const overview = page.locator('app-stalker-itv-all-items');
        const { tiles, rows } = channelsOf(overview);
        const firstTitle = tiles.first().locator('.channel-tile-now-title');
        await expect(firstTitle).toHaveText(/\S/);
        expect(bulkRequests).toBe(1);
        const title = await firstTitle.innerText();
        const channel = await tiles
            .first()
            .locator('[data-test-id="channel-tile-title"]')
            .innerText();

        // Direct's own head: the portal's channels, and nothing of a guide it
        // cannot tell of; the bar's search filters the page and a portal has no
        // category masks, so neither the toolbar's field nor « Categories ».
        await expect(
            overview.locator('[data-test-id="live-page-counts"]')
        ).toHaveText(/^\s*\d+ channels\s*$/);
        await expect(
            overview.locator('[data-test-id="live-refresh"]')
        ).toBeEnabled();
        await expect(overview.locator('app-live-list-search')).toHaveCount(0);
        await expect(
            overview.locator('[data-test-id="live-manage-categories"]')
        ).toHaveCount(0);

        await page.evaluate(axe.source);
        await expectNoOverviewViolation(page);

        await overview.locator('[data-test-id="live-view-list"]').click();
        await expect(rows.first().locator('.channel-row-title')).toHaveText(
            channel
        );
        await expect(rows.first().locator('.channel-row-now')).toHaveText(
            title
        );
        await expect(rows.first()).toHaveCSS('height', '56px');
        await expectNoOverviewViolation(page);
        // A reload restarts the app: its start screen (« Preparing your library »),
        // then the full channel list, then the programmes — over 5 s under load
        // (3 red in 6 at this wait, 16 Dec 2026 00:50, each page still loading).
        await page.reload();
        await waitForStartup(page);
        await expect(rows.first().locator('.channel-row-now')).toHaveText(
            title,
            {
                timeout: 30_000,
            }
        );
        await expect(tiles).toHaveCount(0);
        await page.screenshot({
            animations: 'disabled',
            path: testInfo.outputPath('overview-list.png'),
        });

        await overview.locator('[data-test-id="live-view-grid"]').click();
        await expect(firstTitle).toHaveText(title);
        await page
            .getByRole('button', { name: 'Hide channels list', exact: true })
            .click();
        // One way back, the page's own, clear of the header's title.
        const restore = page.locator('.content-container > .sidebar-restore');
        await expect(restore).toHaveCount(1);
        await expect(restore).toBeVisible();

        for (const width of [1440, 768, 390]) {
            await page.setViewportSize({ width, height: 960 });
            await expect
                .poll(() => page.evaluate(headerGeometry))
                .toEqual({ overlaps: false, overflows: false });
        }
        await page.setViewportSize({ width: 1440, height: 960 });
        await waitForFoldedColumn(page);
        const card = tiles.first();
        await expect(card).toHaveCSS('height', '78px');
        await expect(card).toHaveCSS('border-top-left-radius', '14px');
        await page.mouse.move(0, 0);
        const background = await card.evaluate(
            (e) => getComputedStyle(e).backgroundColor
        );
        await card.hover();
        await expect(card).not.toHaveCSS('background-color', background);
        await expect(card).toHaveCSS('box-shadow', 'none');
        await card.focus();
        await page.keyboard.press('Tab');
        const nextCard = tiles.nth(1);
        await expect(nextCard).toBeFocused();
        await expect(nextCard).toHaveCSS('outline-width', '2px');
        await expect(nextCard).toHaveCSS('outline-style', 'solid');
        await expect(nextCard).toHaveCSS('outline-offset', '3px');
        await page.screenshot({
            animations: 'disabled',
            path: testInfo.outputPath('overview-grid-aurora.png'),
        });
        // The next parts need the categories back.
        await restore.click();
    });

    await test.step('the overview sorts its channels, keeps the order, and stars one without playing it', async () => {
        const overview = page.locator('app-stalker-itv-all-items');
        const { tiles } = channelsOf(overview);
        await expect(tiles.first()).toBeVisible({ timeout: 20_000 });
        const names = () =>
            overview
                .locator('[data-test-id="channel-tile-title"]')
                .allInnerTexts();
        const served = await names();
        const byName = new Intl.Collator(undefined, {
            numeric: true,
            sensitivity: 'base',
        });
        const sorted = [...served].sort((a, b) => byName.compare(b, a));
        expect(served).not.toEqual(sorted);

        await overview
            .locator('[data-test-id="live-sort-select"]')
            .selectOption('name-desc');
        await expect.poll(names).toEqual(sorted);

        const star = tiles.first().locator('[data-test-id="grid-card-fav"]');
        await expect(star).toHaveAttribute('aria-pressed', 'false');
        await star.click();
        await expect(star).toHaveAttribute('aria-pressed', 'true');
        await expect(
            overview.locator('[data-test-id="live-page-favorites"]')
        ).toContainText('1');
        await expect(page.locator('app-web-player-view')).toHaveCount(0);

        // Both are kept: the order on this device, the star in the portal's own.
        await page.reload();
        await waitForStartup(page);
        await expect(tiles.first()).toBeVisible({ timeout: 30_000 });
        await expect.poll(names).toEqual(sorted);
        await expect(star).toHaveAttribute('aria-pressed', 'true');
    });

    await test.step('the live sidebar header reaches the divider', async () => {
        await page.getByRole('link', { name: /live|itv/i }).click();
        // The live page loads its own chunk first: a category clicked before
        // it opens is still a movie one, and that click cancels the way to
        // the live page (red 3 times in 6 under 8 workers, 25 Nov 2026).
        await expect(page.locator('app-stalker-itv-all-items')).toBeVisible({
            timeout: 20_000,
        });
        await page.locator('.context-panel .category-item').nth(1).click();
        const sidebar = page.locator('app-stalker-live-stream-layout .sidebar');
        await expect(sidebar.locator('.channel-name').first()).toBeVisible();

        const selected = page.locator(
            '.context-panel .category-item[aria-current="true"]'
        );
        await selected.focus();
        await pressTab(page, browserName);
        await pressTab(page, browserName, 'backward');
        await expectNavigationFocus(selected);

        for (const width of [1280, 360]) {
            await page.setViewportSize({ width, height: 800 });
            const gap = await sidebar.evaluate((el) => {
                const header = el.querySelector('.sidebar-header');
                if (!header) throw new Error('Missing sidebar header');
                return (
                    el.getBoundingClientRect().right -
                    parseFloat(getComputedStyle(el).borderRightWidth) -
                    header.getBoundingClientRect().right
                );
            });
            expect(Math.abs(gap)).toBeLessThanOrEqual(1);
            await sidebar.screenshot({
                path: testInfo.outputPath(`live-sidebar-aurora-${width}.png`),
                animations: 'disabled',
            });
        }
    });
});
