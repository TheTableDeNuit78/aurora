import type { Locator, Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    goToDashboard,
    launchElectronApp,
    openSettings,
    openSettingsSection,
    resetMockServers,
    saveSettings,
    setSwitch,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import { fetchXtreamVodFixture, getXtreamTitle } from './portal-mock-fixtures';

// 4.2 f and g (Hugo, 24 Nov 2026 at 20:23: « commence par la série 1 »).
// f — a sheet's rows (« Titres similaires », the cast) scrolled sideways with
// no bar at all, IPTVnator's `scrollbar-width: none`; the old row
// (`.relatedRow .rowScroll`, styles.css:3129-3135) kept a thin one, and set
// no `scrollbar-color` (styles.css:421): the system's thin bar.
// g — the old `.btn:active { transform: translateY(1px) }`
// (styles.css:1729-1731): every button of the sheet sinks 1 px while held.
// `marketing` keeps the mock's own catalogue; its first movie is « Black
// Harbor ».

function css(locator: Locator, property: string): Promise<string> {
    return locator.evaluate(
        (element, name) => getComputedStyle(element).getPropertyValue(name),
        property
    );
}

async function openBlackHarbor(page: Page): Promise<void> {
    await page.getByTestId('bar-tab-movies').click();
    await expect(page).toHaveURL(/\/vod/);
    await page
        .locator('app-workspace-context-panel .category-item:visible')
        .first()
        .click();
    const card = page.locator('.category-content-layout mat-card').first();
    await expect(card).toBeVisible({ timeout: 20_000 });
    await card.click();
    await expect(page.locator('.details__title')).toContainText(
        'Black Harbor',
        { timeout: 20_000 }
    );
    await page.mouse.move(1, 1);
}

/** Held down, then let go away from it: no click. */
async function pressed(page: Page, button: Locator): Promise<string> {
    await button.hover();
    await page.mouse.down();
    // Its 130 ms slide.
    await expect.poll(() => css(button, 'transform')).not.toBe('none');
    await button.evaluate((element) =>
        Promise.all(element.getAnimations().map((a) => a.finished))
    );
    const transform = await css(button, 'transform');
    await page.mouse.move(1, 1);
    await page.mouse.up();
    return transform;
}

test('@electron @aurora a sheet row keeps the old thin bar, and its buttons sink 1 px while held', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(150_000);
    await resetMockServers(request, ['xtream']);
    const credentials = { username: 'marketing', password: 'marketing' };
    // Enough recommendations to overflow the row at 1600 px.
    const catalog = await fetchXtreamVodFixture(request, credentials);
    const titles = catalog.items
        .map(getXtreamTitle)
        .filter((name) => name !== 'Black Harbor')
        .slice(0, 14);
    expect(titles.length).toBeGreaterThan(11);
    const movie = {
        id: 93001,
        title: 'Black Harbor',
        original_title: 'Black Harbor',
        release_date: '2026-01-01',
    };
    const app = await launchElectronApp(dataDir);
    const page = app.mainWindow;
    try {
        await page.setViewportSize({ width: 1600, height: 900 });
        await page.route('https://api.themoviedb.org/**', (route) => {
            const path = new URL(route.request().url()).pathname;
            return route.fulfill({
                json: path.includes('/search/')
                    ? { results: [movie] }
                    : {
                          ...movie,
                          recommendations: {
                              results: titles.map((title, index) => ({
                                  id: 93002 + index,
                                  title,
                                  release_date: `${2010 + index}-05-01`,
                              })),
                          },
                      },
            });
        });
        await openSettings(page);
        await openSettingsSection(page, 'tmdb');
        await setSwitch(
            page.getByTestId('tmdb-enabled').getByRole('switch'),
            true
        );
        await page.getByTestId('tmdb-api-key').fill('fictional-e2e-key');
        await saveSettings(page);
        await goToDashboard(page);
        await addXtreamPortal(page, credentials);
        await waitForXtreamWorkspaceReady(page);
        await openBlackHarbor(page);

        // g — « Lire », « Télécharger » and « ⋯ » sink 1 px while held. The
        // sheet's buttons carry `data-testid` (detail-action-button.html:11,
        // vod-more-menu.html:12), not this suite's `data-test-id`.
        const sunk = 'matrix(1, 0, 0, 1, 0, 1)';
        for (const id of [
            'vod-primary-action',
            // « Télécharger » (vod-details-route.component.html:122).
            'vod-download-start',
            'vod-more-menu',
        ]) {
            expect(
                await pressed(page, page.locator(`[data-testid="${id}"]`)),
                id
            ).toBe(sunk);
        }

        // f — the row overflows, and its bar is the thin one, not hidden and
        // not the page's 16 px one.
        const rail = page.getByTestId('tmdb-similar');
        await expect(rail.locator('.similar-card').first()).toBeVisible({
            timeout: 20_000,
        });
        const scroller = rail.locator('.rail__scroller');
        expect(await css(scroller, 'scrollbar-width')).toBe('thin');
        expect(await css(scroller, 'scrollbar-color')).toBe('auto');
        const bar = await scroller.evaluate((element: HTMLElement) => ({
            overflows: element.scrollWidth > element.clientWidth,
            height: element.offsetHeight - element.clientHeight,
        }));
        expect(bar.overflows).toBe(true);
        // The engine's thin bar, measured on 25 Nov 2026 (10 px; 0 while
        // IPTVnator hid it). The old app's own 16 px bar (styles.css:423-426)
        // never drew here: a `scrollbar-width` drops the `::-webkit-scrollbar`
        // rules (Chromium 121+; the old Electron 44, ours 43).
        expect(bar.height).toBe(10);

        // h — the film's « Lire » keeps its 16 px icon (fiche-film.md:82).
        expect(
            await css(
                page.locator('[data-testid="vod-primary-action"] mat-icon'),
                'font-size'
            )
        ).toBe('16px');
    } finally {
        await closeElectronApp(app);
    }
});

test('@electron @aurora a series sheet’s buttons sink 1 px while held', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(120_000);
    await resetMockServers(request, ['xtream']);
    const app = await launchElectronApp(dataDir);
    const page = app.mainWindow;
    try {
        await page.setViewportSize({ width: 1600, height: 900 });
        await addXtreamPortal(page, {
            username: 'marketing',
            password: 'marketing',
        });
        await waitForXtreamWorkspaceReady(page);
        await page.getByTestId('bar-tab-series').click();
        await expect(page).toHaveURL(/\/series/);
        await page
            .locator('app-workspace-context-panel .category-item:visible')
            .first()
            .click();
        const card = page.locator('.category-content-layout mat-card').first();
        await expect(card).toBeVisible({ timeout: 20_000 });
        await card.click();
        await expect(page.locator('app-episode-item').first()).toBeVisible({
            timeout: 20_000,
        });
        await page.mouse.move(1, 1);

        // The season's row (the old `.serieActions`, fiche-serie.md:47-55):
        // « Lire S01E01 » / « Reprendre E04 », « Télécharger ▾ », « ⋯ ».
        const sunk = 'matrix(1, 0, 0, 1, 0, 1)';
        const quickStart = page.locator('[data-testid="series-quick-start"]');
        await expect(quickStart).toBeEnabled({ timeout: 20_000 });

        // g — each sinks 1 px while held.
        for (const id of [
            'series-quick-start',
            'series-download-menu',
            'series-more-menu',
        ]) {
            expect(
                await pressed(page, page.locator(`[data-testid="${id}"]`)),
                id
            ).toBe(sunk);
        }

        // h — its `play` icon is 15 px (fiche-serie.md:49, 313; SDP:868-874),
        // 6 px from the words; the download menu's is already 15
        // (vod-more-menu.component.scss:72-75).
        const icon = quickStart.locator('mat-icon');
        for (const property of ['width', 'height', 'font-size']) {
            expect(await css(icon, property), property).toBe('15px');
        }
        expect(await css(quickStart, 'column-gap')).toBe('6px');
        const menuIcon = page.locator(
            '[data-testid="series-download-menu"] .more-trigger__icon'
        );
        expect(await css(menuIcon, 'font-size')).toBe('15px');
    } finally {
        await closeElectronApp(app);
    }
});
