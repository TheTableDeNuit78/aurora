import { Locator, Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    openSettings,
    openWorkspaceSection,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import {
    closeDesktopMini,
    expectChannelPicture,
    routePlayableStreams,
} from './playable-stream-fixture';

/**
 * The workspace context panels share one stored width but clamp it to their
 * own limits. Opening a narrower panel used to save its clamped width, so a
 * categories panel widened past Settings' 400px maximum came back at 400.
 * The drag also lands on 520 only if the padded panel does not jump wider
 * when the drag starts.
 *
 * Films' showcase column is the old Aurora's (notes/ecrans-ancien/films.md
 * § 2.4): a width of its own, 260px by default, 180 to 640, which leaves the
 * shared one alone. Series has it too since T7b (18 Nov 2026): the old app's
 * one catalogue browser for both (series.md, `CatalogBrowser.tsx`), so one
 * width for both. Live TV's root lays that column out too since T12-D3
 * (18 Nov 2026, the old app's Direct), and keeps its width in every state
 * since 1.5 (24 Nov 2026), its channels listed (a channel playing, since C63
 * A) included: the old app's one width (direct.md:414-415). The shared width
 * is checked on a film's page, where the column is IPTVnator's.
 */

const SHARED_WIDTH_KEY = 'sidebar-width';
const SHOWCASE_WIDTH_KEY = 'catalog-categories-width';

/** The CSS width the directive sets; the panels are content-box. */
function renderedWidth(panel: Locator): Promise<number> {
    return panel.evaluate((el) => parseFloat(getComputedStyle(el).width));
}

function storedWidth(
    page: Page,
    key: string = SHARED_WIDTH_KEY
): Promise<string | null> {
    return page.evaluate((name) => localStorage.getItem(name), key);
}

async function dragPanelTo(
    page: Page,
    panel: Locator,
    width: number
): Promise<void> {
    const handle = panel.locator(':scope > .resize-handle');
    // The showcase column starts below the showcase: brought into view.
    await handle.scrollIntoViewIfNeeded();
    const box = await handle.boundingBox();
    if (!box) throw new Error('The panel has no resize handle');
    const startX = Math.round(box.x + box.width / 2);
    // Within the window: the showcase column runs past its foot.
    const viewport = page.viewportSize();
    const y = Math.round(
        Math.max(
            box.y + 10,
            Math.min(
                box.y + box.height / 2,
                (viewport?.height ?? box.y + 40) - 20
            )
        )
    );
    // A drag starts from the CSS width, so the panel's padding and border
    // must not count toward the distance.
    const delta = width - (await renderedWidth(panel));

    await page.mouse.move(startX, y);
    await page.mouse.down();
    await page.mouse.move(startX + delta, y, { steps: 10 });
    await page.mouse.up();
}

/**
 * A Live TV category opened and its channels listed: the plain column shows.
 * A category keeps Direct's tiles, and its column, until a channel plays (C63
 * A, Hugo, 18 Nov 2026 at 12:55): its first tile is played for the list.
 */
async function openLiveCategory(page: Page): Promise<Locator> {
    const category = page
        .locator('app-workspace-context-panel .category-item[data-category-id]')
        .filter({ visible: true })
        .first();
    await expect(category).toBeVisible({ timeout: 20_000 });
    await category.click();
    return playFirstLiveTile(page);
}

/**
 * Plays the open category's first tile, for its channel list and the plain
 * column. Leaving Direct keeps the channel in the mini (4b-1): once that is
 * closed, coming back shows the tiles again.
 */
async function playFirstLiveTile(page: Page): Promise<Locator> {
    const tile = page
        .locator('app-live-stream-layout mat-card.grid-card--tile')
        .first();
    await expect(tile).toBeVisible({ timeout: 20_000 });
    await tile.click();
    await expect(
        page
            .locator('app-live-stream-layout .sidebar')
            .getByTestId('channel-item')
            .first()
    ).toBeVisible({ timeout: 20_000 });
    const plain = page.locator(
        'aside.context-panel--route:not(.context-panel--showcase)'
    );
    await expect(plain).toBeVisible({ timeout: 20_000 });
    return plain;
}

test.describe('Electron shared sidebar width', () => {
    test('@persistence @electron keeps a widened categories panel across Settings, which has no panel', async ({
        dataDir,
        request,
    }) => {
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        try {
            const page = app.mainWindow;
            await page.setViewportSize({ width: 1440, height: 900 });
            await routePlayableStreams(page);
            await addXtreamPortal(page);
            await openWorkspaceSection(page, 'Live TV');
            await waitForXtreamWorkspaceReady(page);
            const categories = await openLiveCategory(page);
            const categoriesUrl = page.url();

            // Direct's column, a channel playing: the old one's width (1.5).
            await dragPanelTo(page, categories, 520);
            await expect.poll(() => renderedWidth(categories)).toBe(520);
            await expect
                .poll(() => storedWidth(page, SHOWCASE_WIDTH_KEY))
                .toBe('520');
            expect(await storedWidth(page)).toBeNull();

            // The settings show their sections as pills on the page (mock-up
            // reglages.html): no side panel, and the stored width stays.
            await expectChannelPicture(page);
            await openSettings(page);
            await expect(
                page.locator('.settings-pills .settings-section-item.active')
            ).toBeVisible();
            await expect(page.locator('aside.context-panel')).toHaveCount(0);
            expect(await storedWidth(page, SHOWCASE_WIDTH_KEY)).toBe('520');

            await closeDesktopMini(page);
            await page.goBack();
            await page.waitForURL(categoriesUrl);
            await playFirstLiveTile(page);
            await expect(categories).toBeVisible();
            await expect.poll(() => renderedWidth(categories)).toBe(520);
            expect(await storedWidth(page, SHOWCASE_WIDTH_KEY)).toBe('520');
        } finally {
            await closeElectronApp(app);
        }
    });

    test('@persistence @electron gives the Films showcase column a width of its own', async ({
        dataDir,
        request,
    }) => {
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        try {
            const page = app.mainWindow;
            await page.setViewportSize({ width: 1440, height: 900 });
            await addXtreamPortal(page);
            await openWorkspaceSection(page, 'Movies');
            await waitForXtreamWorkspaceReady(page);
            const column = page.locator('aside.context-panel--showcase');
            await expect(column).toBeVisible({ timeout: 30_000 });
            // The old column's 260px, its whole box.
            await expect.poll(() => renderedWidth(column)).toBe(260);
            await expect
                .poll(() =>
                    column.evaluate((el) => el.getBoundingClientRect().width)
                )
                .toBe(260);

            await dragPanelTo(page, column, 400);
            await expect.poll(() => renderedWidth(column)).toBe(400);
            await expect
                .poll(() => storedWidth(page, SHOWCASE_WIDTH_KEY))
                .toBe('400');
            expect(await storedWidth(page)).toBeNull();

            // The old limits: 640 at most, 180 at least.
            await dragPanelTo(page, column, 760);
            await expect.poll(() => renderedWidth(column)).toBe(640);
            await dragPanelTo(page, column, 120);
            await expect.poll(() => renderedWidth(column)).toBe(180);
            await dragPanelTo(page, column, 400);
            await expect.poll(() => renderedWidth(column)).toBe(400);

            // A film opened: the same column, list and all, turns into
            // IPTVnator's at the shared width (V, 18 Nov 2026), at once —
            // neither its width nor its padding slides from one to the other,
            // as a new column did not; back on Films, 400 again.
            await column.evaluate((el: HTMLElement) => {
                el.setAttribute('data-e2e-same-column', '');
                const runs: string[] = [];
                Object.assign(window, { columnTransitions: runs });
                el.addEventListener('transitionrun', (event) => {
                    if (event.target === el) runs.push(event.propertyName);
                });
            });
            await page
                .locator(
                    'app-grid-list.category-content-grid--showcase mat-card'
                )
                .first()
                .click();
            await expect(
                page.locator('[data-testid="vod-watched-toggle"]')
            ).toBeVisible({ timeout: 20_000 });
            const sameColumn = page.locator(
                'aside.context-panel--route[data-e2e-same-column]'
            );
            await expect(sameColumn).not.toHaveClass(/context-panel--showcase/);
            await expect.poll(() => renderedWidth(sameColumn)).toBe(300);
            // The directive gives the transition back a frame later.
            await expect
                .poll(() => sameColumn.evaluate((el) => el.style.transition))
                .toBe('');
            await page.goBack();
            await expect(sameColumn).toHaveClass(/context-panel--showcase/, {
                timeout: 20_000,
            });
            await expect.poll(() => renderedWidth(sameColumn)).toBe(400);
            await expect
                .poll(() => sameColumn.evaluate((el) => el.style.transition))
                .toBe('');
            expect(
                await page.evaluate(
                    () =>
                        (window as unknown as { columnTransitions: string[] })
                            .columnTransitions
                )
            ).toEqual([]);
            expect(await storedWidth(page)).toBeNull();

            // Series, the same browser, takes the same column width.
            await openWorkspaceSection(page, 'Series');
            await expect(page).toHaveURL(/\/series/);
            await expect(column).toBeVisible({ timeout: 30_000 });
            await expect.poll(() => renderedWidth(column)).toBe(400);

            // Live TV's root lays Films' column out too (T12-D3), its width
            // with it; in a category, its channels listed, the column is
            // IPTVnator's again but keeps that width (1.5): the shared one
            // stays untouched.
            await openWorkspaceSection(page, 'Live TV');
            await expect(column).toBeVisible({ timeout: 30_000 });
            await expect.poll(() => renderedWidth(column)).toBe(400);
            const live = await openLiveCategory(page);
            await expect.poll(() => renderedWidth(live)).toBe(400);
            expect(await storedWidth(page)).toBeNull();

            await openWorkspaceSection(page, 'Movies');
            await expect(column).toBeVisible({ timeout: 30_000 });
            await expect.poll(() => renderedWidth(column)).toBe(400);
        } finally {
            await closeElectronApp(app);
        }
    });
});
