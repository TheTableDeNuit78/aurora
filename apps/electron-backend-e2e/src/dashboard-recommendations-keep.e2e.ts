import type { APIRequestContext, Page, TestInfo } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { appendFileSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crashElectronApp } from './support/crash-electron-app';
import {
    addXtreamPortal,
    clickCategoryByNameExact,
    closeElectronApp,
    expect,
    goToDashboard,
    launchElectronApp,
    type LaunchedElectronApp,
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
// history, and « Vider » hides its titles from the Home page only (C137 b,
// Hugo, 25 Nov 2026 at 15:52): they stay in the History, and stay seeds,
// across a relaunch too.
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

// PROBE (window 3, 26 Dec 2026), never delivered: does localStorage reach the
// disk when Aurora closes?
const SEEDS_KEY = 'aurora:dashboard-kept-seeds';
const MARKS_KEY = 'aurora:dashboard-hidden-from-home';
const ROUNDS_FILE = join(tmpdir(), 'aurora-probe-close-rounds.txt');

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** The profile's Local Storage files, the oldest first, as latin1 text. */
function localStorageFiles(dataDir: string): string[] {
    const base = join(dataDir, 'user-data', 'Local Storage', 'leveldb');
    try {
        return readdirSync(base)
            .filter((name) => /\.(log|ldb)$/.test(name))
            .sort()
            .map((name) => {
                try {
                    return readFileSync(join(base, name), 'latin1');
                } catch {
                    return '';
                }
            });
    } catch {
        return [];
    }
}

const isOnDisk = (dataDir: string, text: string) =>
    localStorageFiles(dataDir).some((file) => file.includes(text));

/** Each write of the seeds on the disk, in order: T with titles, E empty. */
function seedsOnDisk(dataDir: string): string {
    let told = '';
    for (const file of localStorageFiles(dataDir)) {
        let at = file.indexOf('kept-seeds');
        while (at >= 0) {
            const value = file
                .slice(at, at + 60)
                .split('\0')
                .join('');
            told += value.includes('"title"') ? 'T' : 'E';
            at = file.indexOf('kept-seeds', at + 1);
        }
    }
    return told || '-';
}

/** The close every e2e uses, timed, and how the process ended. */
async function timedClose(app: LaunchedElectronApp): Promise<string> {
    const child = app.electronApp.process();
    const from = Date.now();
    await closeElectronApp(app);
    return `${Date.now() - from}ms/${child.exitCode}/${child.signalCode}`;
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

// In a test, « project.repeatEach » is always 1 (Playwright 1.66.1 changes it in
// its runner only): the bench's own mark says these are the rounds.
// Without that mark, a second round falls: never again green without a word.
function inRounds(testInfo: TestInfo): boolean {
    const marked = Boolean(process.env['AURORA_VOIE_WORKERS']);
    if (!marked && testInfo.repeatEachIndex > 0)
        throw new Error('PROBE MUTE: AURORA_VOIE_WORKERS is not set');
    return marked;
}

/** One line per round; the last round waits for the others and tells all. */
async function tellRound(line: string, testInfo: TestInfo): Promise<void> {
    const rounds = 100;
    if (!inRounds(testInfo)) return;
    appendFileSync(ROUNDS_FILE, `r${testInfo.repeatEachIndex} ${line}\n`);
    if (testInfo.repeatEachIndex !== rounds - 1) return;
    const read = () =>
        readFileSync(ROUNDS_FILE, 'utf8').split('\n').filter(Boolean);
    const end = Date.now() + 180_000;
    while (read().length < rounds && Date.now() < end) await pause(500);
    throw probeError(`CLOSE, ${read().length} of ${rounds} rounds`, read());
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
}, testInfo) => {
    // The last round waits for the others.
    test.setTimeout(480_000);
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
        // Had the emptied row taken seeds away, the rail would load again:
        // time for it to settle before judging it.
        await page.waitForTimeout(3_000);
        await expect(recommended).toHaveCount(1);
        await expect(recommendedCards).toHaveCount(shownBefore);
        for (const movie of watched) {
            await expect(
                recommendedCards.filter({ hasText: movie.title })
            ).toHaveCount(0);
        }

        // Closed 3 s after the last write, as before: what is on the disk?
        const asked = await page.evaluate(
            (key) => localStorage.getItem(key)?.length ?? 0,
            SEEDS_KEY
        );
        const before = seedsOnDisk(dataDir);
        const closed = await timedClose(app);
        const after = seedsOnDisk(dataDir);
        app = await launchElectronApp(dataDir);
        page = app.mainWindow;
        const [seeds, marks, keys] = await page.evaluate(
            ([seedsKey, marksKey]) => [
                localStorage.getItem(seedsKey)?.length ?? 0,
                localStorage.getItem(marksKey)?.length ?? 0,
                localStorage.length,
            ],
            [SEEDS_KEY, MARKS_KEY]
        );
        await tellRound(
            `${closed} ${before}>${after} ${asked}>${seeds} m${marks} k${keys}${seeds === asked ? '' : ' LOST'}`,
            testInfo
        );
    } finally {
        await closeElectronApp(app);
    }
});

test('@probe @electron localStorage on its way to the disk, and at a close', async ({
    dataDir,
}, testInfo) => {
    test.skip(!inRounds(testInfo), 'only in the probe rounds');
    test.setTimeout(600_000);
    const told: string[] = [];
    let app = await launchElectronApp(dataDir);
    const write = async (key: string): Promise<string> => {
        const value = randomUUID();
        await app.mainWindow.evaluate(
            ([name, text]) => localStorage.setItem(name, text),
            [key, value]
        );
        return value;
    };
    const flush = () =>
        app.electronApp.evaluate(({ BrowserWindow }) =>
            BrowserWindow.getAllWindows()[0].webContents.session.flushStorageData()
        );
    try {
        // (i) One key every 6 s, nobody asking: when is each on the disk?
        const waiting = new Map<string, { at: number; index: number }>();
        const reached: string[] = Array(8).fill('never');
        const from = Date.now();
        for (let turn = 0; Date.now() - from < 240_000; turn++) {
            const written = waiting.size + reached.filter(isReached).length;
            if (written < 8 && Date.now() - from >= written * 6_000) {
                waiting.set(await write(`aurora:probe-${written}`), {
                    at: Date.now(),
                    index: written,
                });
            }
            for (const [value, { at, index }] of waiting) {
                if (!isOnDisk(dataDir, value)) continue;
                reached[index] = `${Date.now() - at}`;
                waiting.delete(value);
            }
            if (reached.every(isReached)) break;
            await pause(100);
        }
        told.push(`alone, ms to the disk: ${reached.join(' ')}`);

        // (ii) The same, the app asked to write.
        const flushed: string[] = [];
        for (let turn = 0; turn < 5; turn++) {
            const value = await write('aurora:probe-flush');
            const at = Date.now();
            await flush();
            const answered = Date.now() - at;
            while (!isOnDisk(dataDir, value) && Date.now() - at < 20_000)
                await pause(5);
            flushed.push(
                `${answered}/${isOnDisk(dataDir, value) ? Date.now() - at : 'never'}`
            );
        }
        told.push(
            `flushStorageData, ms answered/on the disk: ${flushed.join(' ')}`
        );

        // (iii) to (v) Written, a wait, then the end; the next launch reads it.
        const ends = [
            { wait: 0, how: 'close' },
            { wait: 0, how: 'close' },
            { wait: 1_000, how: 'close' },
            { wait: 3_000, how: 'close' },
            { wait: 3_000, how: 'close' },
            { wait: 8_000, how: 'close' },
            { wait: 0, how: 'flush-close' },
            { wait: 3_000, how: 'flush-close' },
            { wait: 3_000, how: 'kill' },
            { wait: 3_000, how: 'flush-kill' },
        ] as const;
        for (const { wait, how } of ends) {
            const value = await write('aurora:probe-end');
            await pause(wait);
            const before = isOnDisk(dataDir, value) ? 'disk' : 'no';
            if (how === 'flush-close')
                await app.electronApp.evaluate(
                    ({ app: main, BrowserWindow }) => {
                        const { session } =
                            BrowserWindow.getAllWindows()[0].webContents;
                        main.once('before-quit', () =>
                            session.flushStorageData()
                        );
                    }
                );
            if (how === 'flush-kill') await flush();
            let ended = 'killed';
            if (how === 'kill' || how === 'flush-kill') {
                // Windows: the process is the cmd.exe around Electron.
                await crashElectronApp(app, dataDir);
            } else {
                ended = await timedClose(app);
            }
            const after = isOnDisk(dataDir, value) ? 'disk' : 'no';
            app = await launchElectronApp(dataDir);
            const found = await app.mainWindow.evaluate(() =>
                localStorage.getItem('aurora:probe-end')
            );
            told.push(
                `${how} after ${wait}: ${before}>${after}, ${ended}, ${found === value ? 'kept' : 'LOST'}`
            );
        }
    } finally {
        await closeElectronApp(app);
    }
    throw probeError('LOCAL STORAGE', told);
});

function isReached(told: string): boolean {
    return told !== 'never';
}
