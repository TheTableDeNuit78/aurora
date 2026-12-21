import { createServer } from 'node:http';
import type { Locator, Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
    xtreamMockServer,
} from './electron-test-fixtures';
import {
    routePlayableStreams,
    startAndConfirmPlayback,
} from './playable-stream-fixture';
import { startSlowXtreamPortal } from './support/slow-xtream-portal';

// 4.4, the series sheet's last gaps with the old Aurora (Hugo, 24 Nov 2026
// at 20:23: « commence par la série 1 » ; the plan, PARTAGE-3.md:103):
// - 7: « Séries similaires » (the first row under the episodes) 28 px under
//   the list (`.relatedRow` margin-top, fiche-serie.md:112, :414);
// - 9: a season change fades the list in from 8 px below over 260 ms
//   (SeriesDetailPage.tsx:340-357, fiche-serie.md:96-98);
// - 10: the waiting rows let the pointer through (CSS:4946-4948);
// - 12: an episode without its own image shows the series' poster, sharp,
//   else its number « 02 », 14 px / 700 (SDP:973-978, fiche-serie.md:376-377);
// - 13: the title underlines under the pointer and with the keyboard's focus
//   (CSS:5130-5149), and a click on it plays (D252);
// - 19: a search that finds nothing leaves the list empty (fiche-serie.md:
//   447-448); the sentence stays for screen readers only.
// `marketing`'s first series is « Skyline Sentinels » (three seasons of six).

type Box = { x: number; y: number; width: number; height: number };
type Still = 'as-sent' | 'no-still' | 'no-still-no-poster';

async function box(locator: Locator): Promise<Box> {
    const found = await locator.boundingBox();
    expect(found).not.toBeNull();
    return found as Box;
}

function css(locator: Locator, property: string): Promise<string> {
    return locator.evaluate(
        (element, name) => getComputedStyle(element).getPropertyValue(name),
        property
    );
}

/** Relays the mock; the second episode of season 1 can lose its image. */
async function createStillPortal() {
    const state = { still: 'as-sent' as Still, cover: '' };
    const server = createServer(async (request, response) => {
        const incoming = new URL(request.url ?? '/', xtreamMockServer);
        const upstream = new URL(xtreamMockServer);
        upstream.pathname = incoming.pathname;
        upstream.search = incoming.search;
        try {
            const result = await fetch(upstream, {
                signal: AbortSignal.timeout(30_000),
            });
            const action = incoming.searchParams.get('action') ?? '';
            if (action !== 'get_series_info' || state.still === 'as-sent') {
                const payload = Buffer.from(await result.arrayBuffer());
                response
                    .writeHead(result.status, {
                        'content-type':
                            result.headers.get('content-type') ??
                            'application/octet-stream',
                    })
                    .end(payload);
                return;
            }
            const body = await result.json();
            const second = body.episodes?.['1']?.[1];
            if (second?.info) {
                second.info.movie_image = '';
            }
            if (state.still === 'no-still-no-poster') {
                body.info.cover = '';
            }
            state.cover = body.info.cover;
            response
                .writeHead(result.status, {
                    'content-type': 'application/json',
                })
                .end(JSON.stringify(body));
        } catch {
            response.destroy();
        }
    });
    await new Promise<void>((resolve) =>
        server.listen(0, '127.0.0.1', resolve)
    );
    const { port } = server.address() as { port: number };
    return {
        origin: `http://127.0.0.1:${port}`,
        state,
        close: () =>
            new Promise<void>((resolve) => {
                server.closeAllConnections();
                server.close(() => resolve());
            }),
    };
}

async function openSkylineSentinels(page: Page): Promise<void> {
    await page.getByTestId('bar-tab-series').click();
    await expect(page).toHaveURL(/\/series/);
    await page
        .locator('app-workspace-context-panel .category-item:visible')
        .first()
        .click();
    const card = page
        .locator('.category-content-layout mat-card')
        .filter({ hasText: 'Skyline Sentinels' })
        .first();
    await expect(card).toBeVisible({ timeout: 20_000 });
    await card.click();
    await expect(page.locator('app-episode-item').first()).toBeVisible({
        timeout: 20_000,
    });
    await page.mouse.move(1, 1);
}

test('@electron @aurora the series sheet: the gaps, the season fade, the title and the empty search', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(150_000);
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
        await openSkylineSentinels(page);

        // 7 — the first row under the episodes, 28 px under the list.
        const list = page.locator('app-season-container .episodes-list');
        const firstRow = page
            .locator('.shell__extras [detail-extras] > *:visible')
            .first();
        await expect(firstRow).toBeVisible();
        const listBox = await box(list);
        const rowBox = await box(firstRow);
        expect(rowBox.y - (listBox.y + listBox.height)).toBeCloseTo(28, 0);

        // 13 — the title, plain at rest, underlined under the pointer.
        const item = page.locator('app-episode-item').first();
        const title = item.locator('.episode-item__title');
        expect(await css(title, 'text-decoration-line')).toBe('none');
        await title.hover();
        expect(await css(title, 'text-decoration-line')).toBe('underline');
        await page.mouse.move(1, 1);
        expect(await css(title, 'text-decoration-line')).toBe('none');
        // …and with the keyboard's focus on the row's play target.
        // The row's own ids are `data-testid`, not this suite's attribute.
        await item.locator('[data-testid="episode-play-target"]').focus();
        await page.keyboard.press('Shift+Tab');
        await page.keyboard.press('Tab');
        expect(await css(title, 'text-decoration-line')).toBe('underline');
        await page.locator('body').click({ position: { x: 1, y: 1 } });

        // 9 — another season: the list rises 8 px and fades in, 260 ms.
        const container = page.locator(
            'app-season-container .content-container'
        );
        await container.evaluate((element) => {
            const seen: { duration: unknown; easing: unknown }[] = [];
            (window as unknown as { seasonFades: unknown }).seasonFades = seen;
            const original = element.animate.bind(element);
            element.animate = (keyframes, options) => {
                const timing = options as KeyframeAnimationOptions;
                seen.push({
                    duration: timing?.duration,
                    easing: timing?.easing,
                });
                return original(keyframes, options);
            };
        });
        await page.locator('.season-tabs__pill').nth(1).click();
        await expect
            .poll(() =>
                page.evaluate(
                    () =>
                        (window as unknown as { seasonFades: unknown[] })
                            .seasonFades.length
                )
            )
            .toBe(1);
        expect(
            await page.evaluate(
                () =>
                    (window as unknown as { seasonFades: unknown[] })
                        .seasonFades[0]
            )
        ).toEqual({
            duration: 260,
            easing: 'cubic-bezier(0.2, 0.7, 0.3, 1)',
        });

        // 19 — nothing found: no sentence on screen, the list left empty;
        // the sentence stays for screen readers (role="status").
        const field = page.getByTestId('episode-search');
        await field.fill('nowhere at all');
        const none = page.getByTestId('episode-search-none');
        await expect(none).toHaveText('No episode matches.');
        const noneBox = await box(none);
        expect(noneBox.width).toBeLessThanOrEqual(1);
        expect(noneBox.height).toBeLessThanOrEqual(1);
        await field.press('Escape');

        // 13 — a click on the title plays the episode, as on the row (the
        // old `button.epTitle`, D252). Under the row's target, Playwright
        // would refuse it: « … intercepts pointer events ».
        await routePlayableStreams(page);
        await startAndConfirmPlayback(
            page,
            () =>
                page
                    .locator('app-episode-item')
                    .first()
                    .locator('.episode-item__title')
                    .click({ timeout: 5_000 }),
            1
        );
        await expect(
            page.locator('app-portal-inline-player app-web-player-view')
        ).toHaveCount(1);
    } finally {
        await closeElectronApp(app);
    }
});

test('@electron @aurora an episode without its image shows the poster, sharp, else its number', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(150_000);
    await resetMockServers(request, ['xtream']);
    const portal = await createStillPortal();
    try {
        portal.state.still = 'no-still';
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        try {
            await page.setViewportSize({ width: 1600, height: 900 });
            await addXtreamPortal(page, {
                username: 'marketing',
                password: 'marketing',
                serverUrl: portal.origin,
            });
            await waitForXtreamWorkspaceReady(page);
            await openSkylineSentinels(page);

            const second = page.locator('app-episode-item').nth(1);
            const image = second.locator('.episode-item__thumb img');
            await expect(image).toHaveAttribute('src', portal.state.cover);
            expect(await css(image, 'opacity')).toBe('1');
            expect(await css(image, 'filter')).toBe('none');

            // No poster either: « 02 », 14 px, 700, the faint ink. C145 d1
            // (Hugo, 25 Nov 2026 at 21:00): a sheet opened again shows the
            // answer it kept, and nothing moves; the provider's fresher one,
            // without the poster, is kept for the next opening.
            const cover = portal.state.cover;
            portal.state.still = 'no-still-no-poster';
            await page.goBack();
            await openSkylineSentinels(page);
            await expect.poll(() => portal.state.cover).toBe('');
            await expect(
                page
                    .locator('app-episode-item')
                    .nth(1)
                    .locator('.episode-item__thumb img')
            ).toHaveAttribute('src', cover);
            await page.goBack();
            await openSkylineSentinels(page);
            const number = page
                .locator('app-episode-item')
                .nth(1)
                .locator('.episode-item__still-number');
            await expect(number).toHaveText('02');
            await expect(number).toHaveCSS('font-size', '14px');
            await expect(number).toHaveCSS('font-weight', '700');
            await expect(number).toHaveCSS('color', 'rgb(139, 139, 148)');
        } finally {
            await closeElectronApp(app);
        }
    } finally {
        await portal.close();
    }
});

test('@electron @aurora the waiting rows let the pointer through', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(120_000);
    await resetMockServers(request, ['xtream']);
    const portal = await startSlowXtreamPortal({ get_series_info: 6_000 });
    try {
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        try {
            await page.setViewportSize({ width: 1600, height: 900 });
            await addXtreamPortal(page, {
                username: 'marketing',
                password: 'marketing',
                serverUrl: portal.origin,
            });
            await waitForXtreamWorkspaceReady(page);
            await page.getByTestId('bar-tab-series').click();
            await page
                .locator('app-workspace-context-panel .category-item:visible')
                .first()
                .click();
            const card = page
                .locator('.category-content-layout mat-card')
                .filter({ hasText: 'Skyline Sentinels' })
                .first();
            await expect(card).toBeVisible({ timeout: 20_000 });
            await card.click();
            const waiting = page.locator('app-episode-skeleton');
            await expect(waiting).toBeVisible();
            await expect(waiting).toHaveCSS('pointer-events', 'none');
        } finally {
            await closeElectronApp(app);
        }
    } finally {
        await portal.close();
    }
});
