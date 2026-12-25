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

// PROBE (window 3, 26 Dec 2026), never delivered: why the rail is missing.
const probe = {
    origin: 0,
    routedAt: 0,
    tmdb: [] as string[],
    consoleLines: [] as string[],
    firstLaunch: [] as string[],
};

const sinceOrigin = () => Math.round(Date.now() - probe.origin);

async function probeLaunch(page: Page): Promise<void> {
    probe.firstLaunch = probe.tmdb;
    probe.tmdb = [];
    probe.consoleLines = [];
    probe.origin = await page.evaluate(() => performance.timeOrigin);
    page.on('console', (message) => {
        if (message.type() === 'warning' || message.type() === 'error') {
            probe.consoleLines.push(
                `${sinceOrigin()} ${message.type()} ${message.text().slice(0, 180)}`
            );
        }
    });
}

async function readProbe(
    page: Page,
    when: string,
    catalog: readonly CatalogMovie[]
): Promise<string[]> {
    const state = await page.evaluate(
        async (titles) => {
            const frames = () =>
                (window as unknown as { __rendererFrameCount?: number })
                    .__rendererFrameCount ?? -1;
            const framesBefore = frames();
            await new Promise((done) => setTimeout(done, 1000));
            const drawn = frames() - framesBefore;
            const now = Math.round(performance.now());
            const resources = performance.getEntriesByType(
                'resource'
            ) as (PerformanceResourceTiming & { responseStatus?: number })[];
            const asked = resources
                .filter((entry) => entry.name.includes('themoviedb'))
                .map((entry) => {
                    const url = new URL(entry.name);
                    return `${Math.round(entry.startTime)}+${Math.round(entry.duration)} ${entry.responseStatus ?? '?'} ${url.pathname}${url.searchParams.get('query') ?? ''}`;
                });
            const rows = Array.from(
                document.querySelectorAll('[data-test-id]'),
                (element) => element.getAttribute('data-test-id') ?? ''
            ).filter((id) => /^dashboard-.*-rail(-skeleton)?$/.test(id));
            const matched: string[] = [];
            for (let start = 0; start < titles.length; start += 10) {
                const from = performance.now();
                let told: string;
                try {
                    const found = await window.electron.dbMatchTitles(
                        titles.slice(start, start + 10)
                    );
                    told = String(found.length);
                } catch (error) {
                    told = `FAILED ${String(error).slice(0, 160)}`;
                }
                matched.push(
                    `${told} in ${Math.round(performance.now() - from)}`
                );
            }
            const recent = await window.electron
                .dbGetRecentlyViewed()
                .then((items) =>
                    items.map(
                        (item) =>
                            `${(item as { title?: string }).title} (${(item as { type?: string }).type})`
                    )
                )
                .catch((error) => [`FAILED ${String(error).slice(0, 160)}`]);
            return [
                `frames in 1 s: ${drawn}, ${document.visibilityState}, focus ${document.hasFocus()}, ${location.href.slice(-40)}`,
                `now ${now}, rows: ${rows.join(', ')}; rooms kept: ${document.querySelectorAll('.rails-room').length}`,
                `resources ${resources.length}, TMDB seen by the page: ${asked.join(' ; ')}`,
                `matches: ${matched.join(' ; ')}`,
                `recent: ${recent.join(' ; ')}`,
                `kept seeds: ${localStorage.getItem('aurora:dashboard-kept-seeds')?.slice(0, 300)}`,
            ];
        },
        catalog.map((movie) => movie.name)
    );
    return [
        `WHEN ${when}, routed at ${probe.routedAt}`,
        ...state,
        `TMDB answered here: ${probe.tmdb.join(' ; ')}`,
        `console: ${probe.consoleLines.join(' ; ')}`,
    ];
}

/** The form the GitHub report keeps whole (its « direMessage »). */
function probeError(title: string, lines: readonly string[]): Error {
    return new Error(
        [
            `PROBE ${title}`,
            '- Expected  -  1',
            '+ Received  +  1',
            ...lines.map((line) => line.replace(/\s+/g, ' ')),
        ].join('\n')
    );
}

async function railOrProbe(
    page: Page,
    when: string,
    catalog: readonly CatalogMovie[]
): Promise<void> {
    const rail = page.locator(`[data-test-id="${RECOMMENDED}"]`);
    try {
        await expect(rail).toHaveCount(1, { timeout: 40_000 });
    } catch {
        const lines = await readProbe(page, when, catalog);
        const before = probe.tmdb.length;
        await openSettings(page);
        await goToDashboard(page);
        const from = Date.now();
        const back = await expect(rail)
            .toHaveCount(1, { timeout: 20_000 })
            .then(() => `there after ${Date.now() - from}`)
            .catch(() => 'still missing after 20 s');
        throw probeError(`MISSING, ${when}`, [
            ...lines,
            `left Home and came back: ${back}, asked then: ${probe.tmdb.slice(before).join(' ; ')}`,
            `first launch: ${probe.firstLaunch.join(' ; ')}`,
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
        const from = sinceOrigin();
        const told = `${path} ${url.searchParams.get('query') ?? ''} ${url.searchParams.get('language') ?? ''}`;
        const upstream = await request
            .get(`${xtreamMockServer}/tmdb/3${path}?${url.searchParams}`)
            .catch((error: unknown) => {
                probe.tmdb.push(
                    `${from} FAILED ${told} ${String(error).slice(0, 160)}`
                );
                throw error;
            });
        probe.tmdb.push(
            `${from}+${sinceOrigin() - from} ${upstream.status()} ${told}`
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
    // Rounds 2 and 3 tell the same facts when the rail is there.
    const witness =
        testInfo.repeatEachIndex === 1 || testInfo.repeatEachIndex === 2;
    const witnessed: string[] = [];
    await resetMockServers(request, ['xtream']);
    const vodFixture = await fetchXtreamVodFixture(request, credentials);
    const catalog = await fetchCatalogMovies(request);
    // Two watched, and still five or more left to recommend.
    expect(catalog.length).toBeGreaterThanOrEqual(8);

    let app = await launchElectronApp(dataDir);
    try {
        let page = app.mainWindow;
        await probeLaunch(page);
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
        await railOrProbe(page, 'first visit', catalog);
        if (witness) {
            witnessed.push(...(await readProbe(page, 'first visit', catalog)));
        }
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
        await probeLaunch(page);
        await routeTmdb(page, request, catalog);
        await goToDashboard(page);
        await railOrProbe(page, 'relaunch', catalog);
        if (witness) {
            witnessed.push(...(await readProbe(page, 'relaunch', catalog)));
        }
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
