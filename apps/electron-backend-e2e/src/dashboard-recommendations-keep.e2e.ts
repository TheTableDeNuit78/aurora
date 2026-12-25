import type { APIRequestContext, Page } from '@playwright/test';
import {
    addXtreamPortal,
    clickCategoryByNameExact,
    closeElectronApp,
    expect,
    goToDashboard,
    launchElectronApp,
    openGlobalRecent,
    openSettings,
    openSettingsSection,
    resetMockServers,
    saveSettings,
    setSwitch,
    test,
    waitForXtreamWorkspaceReady,
    xtreamMockServer,
} from './electron-test-fixtures';
import { goBackFromDetail } from './dashboard-e2e-flows';
import { fetchXtreamVodFixture } from './portal-mock-fixtures';
import {
    routePlayableStreams,
    startAndConfirmPlayback,
} from './playable-stream-fixture';

// ---------------------------------------------------------------------------
// Emptying « Reprendre » keeps « Parce que vous avez regardé… »
//
// Hugo, 18 Nov 2026 at 02:23: « les trucs dans reprendre ne doit pas faire
// disparaitre la 4eme categorie ». The recommendations rail is seeded by the
// titles « Reprendre » shows, which « Vider » takes off the Home page; the
// titles it takes out stay seeds, across a relaunch too. And they stay in the
// History (C137 b, Hugo, 25 Nov 2026 at 15:52: « Vider » hides from the Home
// page only).
//
// TMDB is the fixture server's fictional one (`/tmdb/3`, the marketing
// catalog's own titles and years), with each movie's recommendations added
// here: every other movie of the same catalog, so they all match.
// ---------------------------------------------------------------------------

const credentials = { username: 'marketing', password: 'marketing' };
const RESUME = 'dashboard-continue-watching-rail';
const RECOMMENDED = 'dashboard-tmdb-recommendations-rail';

type CatalogMovie = { stream_id: number; name: string };
type MoviePick = { title: string; playlistId: string; vodId: number };

async function fetchCatalogMovies(
    request: APIRequestContext
): Promise<CatalogMovie[]> {
    const response = await request.get(`${xtreamMockServer}/player_api.php`, {
        params: { ...credentials, action: 'get_vod_streams' },
    });
    expect(response.ok()).toBeTruthy();
    return (await response.json()) as CatalogMovie[];
}

async function routeTmdb(
    page: Page,
    request: APIRequestContext,
    catalog: readonly CatalogMovie[]
): Promise<void> {
    await page.route('https://api.themoviedb.org/**', async (route) => {
        const url = new URL(route.request().url());
        const path = url.pathname.replace(/^\/3/, '');
        const upstream = await request.get(
            `${xtreamMockServer}/tmdb/3${path}?${url.searchParams}`
        );
        if (!upstream.ok()) {
            return route.fulfill({ status: 404, json: { status_code: 34 } });
        }
        const body = (await upstream.json()) as Record<string, unknown>;
        const movieId = path.match(/^\/movie\/(\d+)$/)?.[1];
        if (movieId) {
            body['recommendations'] = {
                results: catalog
                    .filter((movie) => movie.stream_id !== Number(movieId))
                    .map((movie) => ({
                        id: movie.stream_id,
                        title: movie.name,
                        original_title: movie.name,
                    })),
            };
        }
        return route.fulfill({ json: body });
    });
}

async function playMovieAt(page: Page, index: number): Promise<MoviePick> {
    const card = page.locator('.category-content-layout mat-card').nth(index);
    await expect(card).toBeVisible({ timeout: 20_000 });
    let title = '';
    await expect(async () => {
        title = ((await card.locator('.title').textContent()) ?? '').trim();
        expect(title.length).toBeGreaterThan(0);
    }).toPass({ timeout: 10_000 });
    await card.click();
    await page.waitForURL(/\/workspace\/xtreams\/[^/]+\/vod\/[^/]+\/[^/]+$/);
    const [, playlistId, vodId] =
        new URL(page.url()).pathname.match(
            /\/workspace\/xtreams\/([^/]+)\/vod\/[^/]+\/([^/]+)$/
        ) ?? [];
    await startAndConfirmPlayback(page, async () => {
        const playButton = page.locator('button.play-btn').first();
        await expect(playButton).toBeVisible({ timeout: 20_000 });
        await playButton.click();
    });
    // Back to the list. The header's Back steps back one level (S2-3b): the
    // playing detail closes its player first, then leaves for the grid.
    await goBackFromDetail(page);
    await expect(page.locator('app-web-player-view')).toHaveCount(0, {
        timeout: 20_000,
    });
    await expect(page.locator('app-portal-detail-shell')).toHaveCount(0, {
        timeout: 20_000,
    });
    return { title, playlistId, vodId: Number(vodId) };
}

test('@dashboard @persistence @electron emptying « Reprendre » keeps « Parce que vous avez regardé… », after a relaunch too', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(240_000);
    await resetMockServers(request, ['xtream']);
    const vodFixture = await fetchXtreamVodFixture(request, credentials);
    const catalog = await fetchCatalogMovies(request);
    // Two watched, and still five or more left to recommend.
    expect(catalog.length).toBeGreaterThanOrEqual(8);

    let app = await launchElectronApp(dataDir);
    try {
        let page = app.mainWindow;
        await routeTmdb(page, request, catalog);
        await routePlayableStreams(page);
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

        await page.getByRole('link', { name: 'Movies', exact: true }).click();
        await clickCategoryByNameExact(page, vodFixture.categoryName);
        const watched = [
            await playMovieAt(page, 0),
            await playMovieAt(page, 1),
        ];
        for (const movie of watched) {
            await page.evaluate(
                ({ playlistId, data }) =>
                    window.electron.dbSavePlaybackPosition(playlistId, data),
                {
                    playlistId: movie.playlistId,
                    data: {
                        contentXtreamId: movie.vodId,
                        contentType: 'vod' as const,
                        positionSeconds: 1200,
                        durationSeconds: 5400,
                    },
                }
            );
        }

        await goToDashboard(page);
        const resumeRail = page.locator(`[data-test-id="${RESUME}"]`);
        const recommended = page.locator(`[data-test-id="${RECOMMENDED}"]`);
        const recommendedCards = page.locator(
            `[data-test-id="${RECOMMENDED}-card"]`
        );
        await expect(
            page.locator(`[data-test-id="${RESUME}-card"]`)
        ).toHaveCount(2, { timeout: 20_000 });
        await expect(recommended).toHaveCount(1, { timeout: 40_000 });
        // The cards the window shows come first, the others right after the
        // row's first image (`dashboard-rail-first-cards.ts`), in the place
        // `.rail__rest` keeps: counted before, the row told 9 of its 18.
        await expect(recommended.locator('.rail__rest')).toHaveCount(0);
        const shownBefore = await recommendedCards.count();
        expect(shownBefore).toBeGreaterThanOrEqual(5);
        // Never a title already watched.
        for (const movie of watched) {
            await expect(
                recommendedCards.filter({ hasText: movie.title })
            ).toHaveCount(0);
        }

        // The whole « Reprendre » row, once confirmed: it leaves at once, and
        // « Annuler » gives it back as it was — the old Aurora's « Vider »
        // (Hugo, 24 Nov 2026 at 13:31).
        const resumeCards = page.locator(`[data-test-id="${RESUME}-card"]`);
        const resumeBefore = await resumeCards.allInnerTexts();
        const toast = page.locator('lib-dashboard-cleared-toast');
        await page.getByTestId(`${RESUME}-clear-all`).click();
        await page.getByTestId('confirm-dialog-confirm').click();
        await expect(resumeRail).toHaveCount(0, { timeout: 20_000 });
        await expect(toast).toContainText('Removed from Home');
        await expect(toast).toContainText('2 titles in progress');
        await page.getByTestId('dashboard-cleared-toast-undo').click();
        await expect(toast).toHaveCount(0);
        await expect(resumeCards).toHaveCount(2, { timeout: 20_000 });
        // Their place, their progress.
        await expect(resumeCards).toHaveText(resumeBefore, {
            useInnerText: true,
        });
        await page.waitForTimeout(3_000);
        await expect(recommendedCards).toHaveCount(shownBefore);

        // Again; its cross closes it, and they are hidden from the Home page
        // then — the history keeps them.
        await page.getByTestId(`${RESUME}-clear-all`).click();
        await page.getByTestId('confirm-dialog-confirm').click();
        await expect(resumeRail).toHaveCount(0, { timeout: 20_000 });
        await page.getByTestId('dashboard-cleared-toast-close').click();
        await expect(toast).toHaveCount(0);
        // The emptied row starts a new load of the rail: let it settle
        // before judging the rail.
        await page.waitForTimeout(3_000);
        await expect(recommended).toHaveCount(1);
        await expect(recommendedCards).toHaveCount(shownBefore);
        for (const movie of watched) {
            await expect(
                recommendedCards.filter({ hasText: movie.title })
            ).toHaveCount(0);
        }

        // Relaunched: « Reprendre » is still empty, the rail still there.
        await closeElectronApp(app);
        app = await launchElectronApp(dataDir);
        page = app.mainWindow;
        await routeTmdb(page, request, catalog);
        await goToDashboard(page);
        await expect(
            page.locator(`[data-test-id="${RECOMMENDED}"]`)
        ).toHaveCount(1, { timeout: 40_000 });
        await expect(page.locator(`[data-test-id="${RESUME}"]`)).toHaveCount(0);
        await expect(
            page.locator(`[data-test-id="${RECOMMENDED}-card"]`)
        ).toHaveCount(shownBefore);

        // The History keeps both: « Vider » erased nothing (C137 b).
        await openGlobalRecent(page);
        const historyTitles = page.locator(
            'app-unified-history-days li.hist-row .hist-title'
        );
        for (const movie of watched) {
            await expect(
                historyTitles.filter({
                    hasText: new RegExp(
                        `^\\s*${movie.title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`
                    ),
                })
            ).toHaveCount(1, { timeout: 20_000 });
        }
    } finally {
        await closeElectronApp(app);
    }
});
