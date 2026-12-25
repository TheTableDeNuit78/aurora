import type { APIRequestContext, Page } from '@playwright/test';
import {
    addXtreamPortal,
    clickCategoryByNameExact,
    closeElectronApp,
    expect,
    goToDashboard,
    launchElectronApp,
    type LaunchedElectronApp,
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

// PROBE (window 3, 26 Dec 2026), never delivered: why the rail is missing.
type ProbeState = typeof globalThis & { probeMatches: string[] };
type ProbeWindow = Window & { probeRows?: string[] };

const probe = {
    origin: 0,
    hookedAt: 0,
    routedAt: 0,
    homeAt: 0,
    tmdb: [] as { at: number; told: string }[],
    consoleLines: [] as string[],
};

const sinceOrigin = () => Math.round(Date.now() - probe.origin);

async function probeLaunch(app: LaunchedElectronApp): Promise<void> {
    const page = app.mainWindow;
    probe.homeAt = 0;
    probe.tmdb = [];
    probe.consoleLines = [];
    probe.origin = await page.evaluate(() => performance.timeOrigin);
    await app.electronApp.evaluate(({ ipcMain }, origin) => {
        type Handler = (...args: unknown[]) => Promise<unknown>;
        const original = (
            ipcMain as typeof ipcMain & {
                _invokeHandlers: Map<string, Handler>;
            }
        )._invokeHandlers.get('DB_MATCH_TITLES')!;
        const told: string[] = [];
        (globalThis as ProbeState).probeMatches = told;
        ipcMain.removeHandler('DB_MATCH_TITLES');
        ipcMain.handle('DB_MATCH_TITLES', async (event, titles: string[]) => {
            const from = Date.now();
            const say = (what: string) =>
                told.push(
                    `${Math.round(from - origin)}+${Date.now() - from} ${titles.length}>${what}`
                );
            try {
                const rows = (await original(event, titles)) as unknown[];
                say(String(rows.length));
                return rows;
            } catch (error) {
                say(`FAILED ${String(error).slice(0, 160)}`);
                throw error;
            }
        });
    }, probe.origin);
    await page.evaluate(() => {
        const told: string[] = [];
        (window as ProbeWindow).probeRows = told;
        const ids: Record<string, string> = {
            rail: 'dashboard-tmdb-recommendations-rail',
            skeleton: 'dashboard-tmdb-recommendations-rail-skeleton',
            resume: 'dashboard-continue-watching-rail',
        };
        const there: Record<string, boolean> = {};
        const look = () => {
            for (const [name, id] of Object.entries(ids)) {
                const now =
                    document.querySelector(`[data-test-id="${id}"]`) !== null;
                if (now === (there[name] ?? false)) continue;
                there[name] = now;
                told.push(
                    `${Math.round(performance.now())} ${now ? '+' : '-'}${name}`
                );
            }
        };
        look();
        new MutationObserver(look).observe(document.documentElement, {
            childList: true,
            subtree: true,
        });
    });
    probe.hookedAt = sinceOrigin();
    page.on('console', (message) => {
        const text = message.text();
        if (
            (message.type() === 'warning' || message.type() === 'error') &&
            !/Failed to load resource|NG0956|TMDB trending|XtreamPlatforms/.test(
                text
            )
        ) {
            probe.consoleLines.push(`${sinceOrigin()} ${text.slice(0, 160)}`);
        }
    });
}

async function readProbe(
    app: LaunchedElectronApp,
    when: string
): Promise<string[]> {
    const state = await app.mainWindow.evaluate(async (routedAt) => {
        const frames = () =>
            (window as unknown as { __rendererFrameCount?: number })
                .__rendererFrameCount ?? -1;
        const framesBefore = frames();
        await new Promise((done) => setTimeout(done, 1000));
        const drawn = frames() - framesBefore;
        const odd = (
            performance.getEntriesByType(
                'resource'
            ) as (PerformanceResourceTiming & { responseStatus?: number })[]
        )
            .filter(
                (entry) =>
                    entry.name.includes('themoviedb') &&
                    (entry.startTime < routedAt ||
                        entry.responseStatus !== 200) &&
                    !/trending|watch.providers/.test(entry.name)
            )
            .map(
                (entry) =>
                    `${Math.round(entry.startTime)}+${Math.round(entry.duration)} ${entry.responseStatus ?? '?'} ${new URL(entry.name).pathname}`
            );
        const recent = await window.electron
            .dbGetRecentlyViewed()
            .then((items) => items.map((item) => item.title))
            .catch((error) => [`FAILED ${String(error).slice(0, 160)}`]);
        return [
            `now ${Math.round(performance.now())}, frames in 1 s ${drawn}, ${document.visibilityState}, ${location.href.slice(-20)}, rooms ${document.querySelectorAll('.rails-room').length}`,
            `rows: ${(window as ProbeWindow).probeRows?.join(' ; ')}`,
            `TMDB before the route or not 200: ${odd.slice(0, 12).join(' ; ')}`,
            `recent: ${recent.join(' ; ')}`,
            `kept seeds: ${localStorage.getItem('aurora:dashboard-kept-seeds')?.length ?? 'none'} letters`,
        ];
    }, probe.routedAt);
    const matches = await app.electronApp.evaluate(() =>
        (globalThis as ProbeState).probeMatches.slice(-24)
    );
    return [
        `WHEN ${when}: hooked ${probe.hookedAt}, routed ${probe.routedAt}, home ${probe.homeAt}`,
        ...state,
        `matches: ${matches.join(' ; ')}`,
        `TMDB since home: ${probe.tmdb
            .filter((one) => one.at >= probe.homeAt)
            .slice(0, 40)
            .map((one) => one.told)
            .join(' ; ')}`,
        `console: ${probe.consoleLines.slice(-10).join(' ; ')}`,
    ];
}

/** The form the GitHub report keeps whole (its « direMessage »). */
function probeError(title: string, lines: readonly string[]): Error {
    return new Error(
        [
            `PROBE ${title}`,
            '- Expected  -  1',
            '+ Received  +  1',
            ...lines.map((line) => line.replace(/\s+/g, ' ').slice(0, 2600)),
        ].join('\n')
    );
}

async function railOrProbe(
    app: LaunchedElectronApp,
    when: string
): Promise<void> {
    const page = app.mainWindow;
    const rail = page.locator(`[data-test-id="${RECOMMENDED}"]`);
    try {
        await expect(rail).toHaveCount(1, { timeout: 40_000 });
    } catch {
        const lines = await readProbe(app, when);
        await openSettings(page);
        await goToDashboard(page);
        const from = Date.now();
        const back = await expect(rail)
            .toHaveCount(1, { timeout: 20_000 })
            .then(() => `there after ${Date.now() - from}`)
            .catch(() => 'still missing after 20 s');
        throw probeError(`MISSING, ${when}`, [
            `left Home and came back: ${back}`,
            ...lines,
        ]);
    }
}

async function routeTmdb(
    page: Page,
    request: APIRequestContext,
    catalog: readonly CatalogMovie[]
): Promise<void> {
    await page.route('https://api.themoviedb.org/**', async (route) => {
        const url = new URL(route.request().url());
        const path = url.pathname.replace(/^\/3/, '');
        const at = sinceOrigin();
        const upstream = await request.get(
            `${xtreamMockServer}/tmdb/3${path}?${url.searchParams}`
        );
        probe.tmdb.push({
            at,
            told: `${at}+${sinceOrigin() - at} ${upstream.status()} ${path}${url.searchParams.get('query') ?? ''}`,
        });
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
    probe.routedAt = sinceOrigin();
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
}, testInfo) => {
    test.setTimeout(300_000);
    // Round 2 tells the same facts when the rail is there.
    const witness = testInfo.repeatEachIndex === 1;
    const witnessed: string[] = [];
    await resetMockServers(request, ['xtream']);
    const vodFixture = await fetchXtreamVodFixture(request, credentials);
    const catalog = await fetchCatalogMovies(request);
    // Two watched, and still five or more left to recommend.
    expect(catalog.length).toBeGreaterThanOrEqual(8);

    let app = await launchElectronApp(dataDir);
    try {
        let page = app.mainWindow;
        await probeLaunch(app);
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

        probe.homeAt = sinceOrigin();
        await goToDashboard(page);
        const resumeRail = page.locator(`[data-test-id="${RESUME}"]`);
        const recommended = page.locator(`[data-test-id="${RECOMMENDED}"]`);
        const recommendedCards = page.locator(
            `[data-test-id="${RECOMMENDED}-card"]`
        );
        await expect(
            page.locator(`[data-test-id="${RESUME}-card"]`)
        ).toHaveCount(2, { timeout: 20_000 });
        await railOrProbe(app, 'first visit');
        if (witness) witnessed.push(...(await readProbe(app, 'first visit')));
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
        await probeLaunch(app);
        await routeTmdb(page, request, catalog);
        await goToDashboard(page);
        await railOrProbe(app, 'relaunch');
        if (witness) witnessed.push(...(await readProbe(app, 'relaunch')));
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
        if (witness) {
            throw probeError('WITNESS, the rail is there', witnessed);
        }
    } finally {
        await closeElectronApp(app);
    }
});
