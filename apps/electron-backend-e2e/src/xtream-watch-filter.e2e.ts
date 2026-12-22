import type { Locator, Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    openWorkspaceSection,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import { applyTheme } from './theme-contrast';
import {
    expectRendererReloadedOnRoute,
    reloadFromMainProcess,
} from './renderer-reload.support';
import { openAccountByTitle } from './support/open-active-account';

// The watch status is the toolbar's second list, beside the sort one, since
// « Refine » left (C170 a, Hugo, 28 Nov 2026 at 21:35 and 21:44): no menu to
// open, its choice in sight, lit while it filters.

type WatchStatus = 'unwatched' | 'in-progress' | 'watched';

function watchList(page: Page): Locator {
    return page.getByTestId('catalog-watch-select');
}

async function chooseWatchStatus(
    page: Page,
    status: WatchStatus
): Promise<void> {
    const list = watchList(page);
    await list.selectOption(status);
    await expect(list).toHaveValue(status);
    await expect(list).toHaveClass(/is-on/);
}

/**
 * The lit list's text against every colour of its gradient (each stop set on
 * whatever its ancestors paint under it), or against its plain colour in a
 * theme without the gradient: the worst ratio, wherever the gradient's 160 %
 * size puts its visible part.
 */
function litListContrast(list: Locator): Promise<number> {
    return list.evaluate((element) => {
        type Color = [number, number, number, number];
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 1;
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('no 2d canvas to read colours with');
        const parse = (css: string): Color => {
            ctx.clearRect(0, 0, 1, 1);
            ctx.fillStyle = css;
            ctx.fillRect(0, 0, 1, 1);
            const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
            return [r, g, b, a / 255];
        };
        const over = (front: Color, back: Color): Color => {
            const alpha = front[3] + back[3] * (1 - front[3]);
            return [0, 1, 2]
                .map((i) =>
                    alpha
                        ? (front[i] * front[3] +
                              back[i] * back[3] * (1 - front[3])) /
                          alpha
                        : 0
                )
                .concat(alpha) as Color;
        };
        const luminance = ([r, g, b]: Color) =>
            [r, g, b]
                .map((value) => {
                    const s = value / 255;
                    return s <= 0.04045
                        ? s / 12.92
                        : ((s + 0.055) / 1.055) ** 2.4;
                })
                .reduce(
                    (sum, value, index) =>
                        sum + value * [0.2126, 0.7152, 0.0722][index],
                    0
                );
        // What the ancestors paint under the list, from the window up.
        let under: Color = [255, 255, 255, 1];
        const chain: Element[] = [];
        for (let node = element.parentElement; node; node = node.parentElement)
            chain.unshift(node);
        for (const node of chain)
            under = over(parse(getComputedStyle(node).backgroundColor), under);
        const style = getComputedStyle(element);
        under = over(parse(style.backgroundColor), under);
        // A theme without `--app-toolbar-on-bg` (the light one) lights the
        // list in its plain call-to-action colour: no gradient, one back.
        const image = style.backgroundImage;
        const stops = image.match(/rgba?\([^)]*\)/g) ?? [];
        if (image !== 'none' && !stops.length)
            throw new Error(`unread gradient colours: ${image}`);
        const backs = stops.length
            ? stops.map((stop) => over(parse(stop), under))
            : [under];
        const text = luminance(over(parse(style.color), under));
        return Math.min(
            ...backs.map((color) => {
                const back = luminance(color);
                return (
                    (Math.max(text, back) + 0.05) /
                    (Math.min(text, back) + 0.05)
                );
            })
        );
    });
}

test('@electron @xtream @persistence filters movies with durable SQLite history', async ({
    dataDir,
    request,
}) => {
    await resetMockServers(request, ['xtream']);
    let app = await launchElectronApp(dataDir);
    try {
        let page = app.mainWindow;
        await addXtreamPortal(page, {
            username: 'minimal',
            password: 'minimal',
        });
        await waitForXtreamWorkspaceReady(page);
        await openWorkspaceSection(page, 'Movies');
        let cards = page.locator('app-grid-list mat-card');
        await expect(cards.first()).toBeVisible();
        // « Refine » left; the list says « All movies » until one is chosen.
        await expect(page.locator('.refine-action')).toHaveCount(0);
        await expect(watchList(page)).toHaveValue('');
        await expect(watchList(page)).not.toHaveClass(/is-on/);
        await expect(watchList(page).locator('option:checked')).toHaveText(
            'All movies'
        );
        const title = await cards.first().locator('.title').innerText();
        const catalogUrl = page.url();
        await cards.first().click();
        let watched = page.locator('[data-testid="vod-watched-toggle"]');
        await expect(watched).toBeEnabled();
        const movieId = Number(new URL(page.url()).pathname.split('/').pop());
        const playlistId = new URL(catalogUrl).pathname.match(
            /xtreams\/([^/]+)/
        )?.[1];
        expect(playlistId).toBeTruthy();
        await watched.click();
        await expect(watched).toHaveAttribute('aria-pressed', 'true');
        await page.locator('[data-test-id="workspace-header-back"]').click();
        await expect(page).toHaveURL(catalogUrl);
        await chooseWatchStatus(page, 'watched');
        await expect(cards).toHaveCount(1);
        await expect(cards.first()).toContainText(title);

        // The lit list stays legible on its gradient, in both themes.
        for (const theme of ['light', 'dark'] as const) {
            await applyTheme(page, theme);
            expect(
                await litListContrast(watchList(page)),
                `${theme}: the lit list's text`
            ).toBeGreaterThanOrEqual(4.5);
            await page.screenshot({
                path: test.info().outputPath(`watch-filter-${theme}.png`),
            });
        }

        await closeElectronApp(app);
        app = await launchElectronApp(dataDir);
        page = app.mainWindow;
        await openAccountByTitle(page, 'Mock Xtream Portal');
        await openWorkspaceSection(page, 'Movies');
        cards = page.locator('app-grid-list mat-card');
        await expect(cards.first()).toBeVisible();
        // A new start opens on every movie: the status is not kept.
        await expect(watchList(page)).toHaveValue('');
        await expect(watchList(page)).not.toHaveClass(/is-on/);
        await chooseWatchStatus(page, 'watched');
        await expect(cards).toHaveCount(1);
        await expect(cards.first()).toContainText(title);
        await cards.first().click();
        watched = page.locator('[data-testid="vod-watched-toggle"]');
        await expect(watched).toHaveAttribute('aria-pressed', 'true');
        await watched.click();
        await expect(watched).toHaveAttribute('aria-pressed', 'false');
        await page.locator('[data-test-id="workspace-header-back"]').click();
        await expect(page).toHaveURL(catalogUrl);
        await expect(
            page.getByText('No movies match this watch status', { exact: true })
        ).toBeVisible();
        await page
            .getByRole('button', { name: 'Clear watch status', exact: true })
            .click();
        await expect(cards.first()).toContainText(title);
        // The clear button leaves with the state: the focus is on the list,
        // back on « All movies ».
        await expect(watchList(page)).toBeFocused();
        await expect(watchList(page)).toHaveValue('');
        await chooseWatchStatus(page, 'unwatched');
        await expect(cards.first()).toContainText(title);
        await page.evaluate(
            async ({ id, contentId }) => {
                if (!window.electron)
                    throw new Error(
                        'Expected Electron playback-position bridge'
                    );
                await window.electron.dbSavePlaybackPosition(id, {
                    contentType: 'vod',
                    contentXtreamId: contentId,
                    positionSeconds: 30,
                    durationSeconds: 100,
                });
            },
            { id: playlistId!, contentId: movieId }
        );
        await reloadFromMainProcess(app);
        await expectRendererReloadedOnRoute(page, /\/xtreams\/[^/]+\/vod$/);
        await expect(cards.first()).toBeVisible();
        await chooseWatchStatus(page, 'in-progress');
        await expect(cards).toHaveCount(1);
        await expect(cards.first()).toContainText(title);
        // Series has no watch status, and nothing to refine.
        await openWorkspaceSection(page, 'Series');
        await expect(
            page.locator('app-category-content-view').first()
        ).toBeVisible();
        await expect(watchList(page)).toHaveCount(0);
        await expect(page.locator('.refine-action')).toHaveCount(0);
    } finally {
        await closeElectronApp(app);
    }
});
