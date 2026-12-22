import type { Locator, Page } from '@playwright/test';
import {
    addXtreamPortal,
    clickFirstGridListCard,
    closeElectronApp,
    expect,
    launchElectronApp,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';

// ---------------------------------------------------------------------------
// The old Aurora's Series page (Hugo, 18 Nov 2026 at 02:28: "tu fais ecran
// film et series a 100%"; notes/ecrans-ancien/series.md, capture 125216): the
// same browser as Films — the showcase of the account's newest series edge
// to edge under the bar, « Voir les épisodes » on it, the title « Séries »,
// then the categories beside the old toolbar and the old cards.
// ---------------------------------------------------------------------------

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

test.describe("Series as the old Aurora's", () => {
    test('opens on its showcase of series and the title, then the old toolbar and cards', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(180_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        try {
            await page.setViewportSize({ width: 1600, height: 900 });
            // `nouveautes` dates its series in epoch seconds, as real panels
            // do; the default mock's YYYY-MM-DD series never count as added,
            // so its showcase would have no series to show.
            await addXtreamPortal(page, {
                username: 'nouveautes',
                password: 'nouveautes',
            });
            await waitForXtreamWorkspaceReady(page);
            await page.getByTestId('bar-tab-series').click();
            await expect(page).toHaveURL(/\/series/);

            const grid = page.locator(
                'app-grid-list.category-content-grid--showcase'
            );
            const lead = page.getByTestId('catalog-showcase-lead');
            const header = page.locator('.catalog-showcase-header');
            const column = page.locator(
                '.workspace-shell.catalog-showcase app-workspace-shell-context-sidebar'
            );
            // The home page's showcase, with this account's newest series:
            // a series opens on its episodes, no download round.
            const hero = lead.getByTestId('dashboard-hero');
            await expect(hero).toBeVisible({ timeout: 30_000 });
            await expect(lead.locator('.hero__title').first()).not.toBeEmpty();
            await expect(
                hero.getByTestId('dashboard-hero-primary-action')
            ).toContainText('View episodes');
            await expect(
                hero.getByTestId('dashboard-hero-download')
            ).toHaveCount(0);
            await expect(lead.locator('h1.catalog-page-title')).toHaveText(
                'Series'
            );
            // IPTVnator's featured title gives way to it.
            await expect(page.getByTestId('catalog-featured')).toHaveCount(0);
            await expect(page.locator('.is-over-showcase')).toHaveCount(1);
            // The showcase enters as the old one (`fadeUp`: 6px lower, 220ms):
            // measured once it has arrived.
            await hero.evaluate((element) =>
                Promise.all(element.getAnimations().map((a) => a.finished))
            );
            await frames(page);

            // Edge to edge from the window's top; the categories start
            // below the title, beside the header and the cards.
            const leadBox = await box(lead);
            const heroBox = await box(hero);
            expect(heroBox.y).toBeLessThanOrEqual(1);
            expect(heroBox.width).toBeGreaterThan(1500);
            const leadFoot = leadBox.y + leadBox.height;
            const columnBox = await box(column);
            const headerBox = await box(header);
            expect(Math.abs(columnBox.y - leadFoot)).toBeLessThanOrEqual(2);
            expect(Math.abs(headerBox.y - leadFoot)).toBeLessThanOrEqual(2);
            expect(headerBox.x).toBeGreaterThanOrEqual(
                columnBox.x + columnBox.width
            );

            // The old toolbar, Films' own: the sort list, Refresh,
            // Categories, the count at the far right.
            const toolbar = header.locator(
                '.category-content-header.catalog-toolbar'
            );
            const sort = toolbar.getByTestId('catalog-sort-select');
            await expect(sort).toBeVisible();
            await expect(sort).toHaveValue('date-desc');
            await expect(toolbar.getByTestId('catalog-refresh')).toBeVisible();
            await expect(
                toolbar.getByTestId('catalog-manage-categories')
            ).toBeEnabled({ timeout: 20_000 });
            await expect(
                toolbar.getByTestId('catalog-result-count')
            ).toHaveText(/^\s*\d[\d\s,.]* result\(s\)\s*$/);
            await expect(page.locator('.sort-refinement-chip')).toHaveCount(0);

            // The old cards: the framed 2:3 poster, the name under it on the
            // left; a series is never « VU ».
            await expect(grid).toHaveClass(/grid-list--aurora/);
            const first = grid.locator('mat-card').first();
            await expect(first).toBeVisible({ timeout: 30_000 });
            const card = await first.evaluate((element) => {
                const poster = element.querySelector(
                    '.card-thumbnail-container'
                ) as HTMLElement;
                const title = element.querySelector('.title') as HTMLElement;
                const p = poster.getBoundingClientRect();
                const t = title.getBoundingClientRect();
                return {
                    ratio: p.width / p.height,
                    frame: getComputedStyle(poster).borderTopLeftRadius,
                    titleLeft: t.x - p.x,
                    align: getComputedStyle(title).textAlign,
                };
            });
            expect(card.ratio).toBeCloseTo(2 / 3, 2);
            expect(card.frame).toBe('14px');
            expect(Math.abs(card.titleLeft)).toBeLessThan(1);
            expect(card.align).toBe('start');
            await expect(grid.getByTestId('grid-card-seen')).toHaveCount(0);
            const firstCard = await box(first);
            expect(firstCard.x).toBeGreaterThanOrEqual(
                columnBox.x + columnBox.width
            );
        } finally {
            await closeElectronApp(app);
        }
    });

    // The old card's badge (series.md; `badgeDeLaSerie`, D33): a series
    // whose last episode played is finished reads « À SUIVRE », its hint how
    // far — never a « next » number nothing here can check.
    test('writes where a started series stands on its card, its hint on hover', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(180_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        try {
            await page.setViewportSize({ width: 1600, height: 900 });
            await addXtreamPortal(page);
            await waitForXtreamWorkspaceReady(page);
            await page.getByTestId('bar-tab-series').click();
            await expect(page).toHaveURL(/\/series/);
            const grid = page.locator(
                'app-grid-list.category-content-grid--showcase'
            );
            await expect(grid.locator('mat-card').first()).toBeVisible({
                timeout: 30_000,
            });
            // Nothing played yet: no series badge anywhere.
            await expect(grid.getByTestId('grid-card-series')).toHaveCount(0);

            // Season 1 marked watched from the series' detail (the mock's
            // series have 8 episodes a season).
            const title = await clickFirstGridListCard(page);
            await page.waitForURL(/\/series\/[^/]+\/[^/]+$/);
            // « ✓ Saison vue », in the row under the seasons (H26 4-5).
            const season = page.locator(
                'app-season-container .season-actions [data-testid="toggle-season-watched"]'
            );
            await expect(season).toBeVisible({ timeout: 20_000 });
            await season.click();
            await expect(page.locator('.episode-item--watched')).toHaveCount(
                8,
                { timeout: 15_000 }
            );

            await page.getByTestId('bar-tab-series').click();
            await expect(page).toHaveURL(/\/series(\?.*)?$/);
            const card = grid
                .locator('mat-card')
                .filter({ has: page.locator('.title', { hasText: title }) })
                .first();
            const badge = card.getByTestId('grid-card-series');
            await expect(badge).toHaveText('UP NEXT', { timeout: 20_000 });
            await expect(card.getByTestId('grid-card-new')).toHaveCount(0);
            await expect(card.getByTestId('grid-card-seen')).toHaveCount(0);
            await expect(card.locator('app-watched-badge')).toHaveCount(0);
            // The old `.cardBadge`: top left of the card, white on black 72 %.
            const look = await badge.evaluate((element) => {
                const owner = element.closest('mat-card') as HTMLElement;
                const b = element.getBoundingClientRect();
                const c = owner.getBoundingClientRect();
                const s = getComputedStyle(element);
                return {
                    at: [Math.round(b.x - c.x), Math.round(b.y - c.y)],
                    look: [
                        s.fontSize,
                        s.fontWeight,
                        s.color,
                        s.backgroundColor,
                        s.borderTopLeftRadius,
                    ],
                    pointer: s.pointerEvents,
                };
            });
            expect(look).toEqual({
                at: [6, 6],
                look: [
                    '10px',
                    '700',
                    'rgb(255, 255, 255)',
                    'rgba(0, 0, 0, 0.72)',
                    '5px',
                ],
                pointer: 'auto',
            });
            // Its hint on hover says how far: the season's 8 episodes saved
            // in one second, the last of them.
            await badge.hover();
            await expect(page.locator('.mat-mdc-tooltip').last()).toHaveText(
                /^\s*Watched up to S01E08 — open the details for what comes next\s*$/,
                { timeout: 10_000 }
            );
        } finally {
            await closeElectronApp(app);
        }
    });
});
