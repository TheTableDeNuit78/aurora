import type { APIRequestContext, Page, TestInfo } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import {
    appendFileSync,
    closeSync,
    lstatSync,
    openSync,
    readdirSync,
    readFileSync,
    readSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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

// PROBE 4 (window 3, 26 Dec 2026), never delivered: relaunched right after a
// normal close, Aurora sometimes finds an empty localStorage. Is the old one
// still there, and what does it let go of first?
const MARK_KEY = 'aurora:probe-mark';
const ROUNDS = 100;
const RELAUNCHES = 4;
const ROUNDS_FILE = join(tmpdir(), 'aurora-probe-relaunch-rounds.txt');
const MODES = ['now', 'early', 'wait'] as const;
type Mode = (typeof MODES)[number];
type Holder = 'lockfile' | 'storage' | 'process';
type Released = Partial<Record<Holder, number>>;

interface Relaunch {
    readonly name: string;
    readonly first: boolean;
    readonly mode: Mode;
    readonly calibrated: boolean;
    /** Ms since the close was asked. */
    readonly launched: number;
    readonly closed: number;
    readonly ready: number;
    readonly atLaunch: Released;
    readonly released: Released;
    readonly refused: boolean;
    readonly fate: 'kept' | 'back' | 'erased';
    readonly details: readonly string[];
}

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

const storageDir = (dataDir: string) =>
    join(dataDir, 'user-data', 'Local Storage', 'leveldb');

/** A file being deleted answers EPERM or EBUSY: only ENOENT means gone. */
function isThere(path: string): boolean {
    try {
        lstatSync(path);
        return true;
    } catch (error) {
        return (error as NodeJS.ErrnoException).code !== 'ENOENT';
    }
}

/** LevelDB locks the whole of its LOCK file: a read of it is refused. */
function isStorageHeld(dataDir: string): boolean {
    let file: number | undefined;
    try {
        file = openSync(join(storageDir(dataDir), 'LOCK'), 'r+');
        readSync(file, Buffer.alloc(1), 0, 1, 0);
        return false;
    } catch (error) {
        return (error as NodeJS.ErrnoException).code !== 'ENOENT';
    } finally {
        if (file !== undefined) closeSync(file);
    }
}

function isAlive(pid: number): boolean {
    try {
        process.kill(pid, 0);
        return true;
    } catch (error) {
        return (error as NodeJS.ErrnoException).code !== 'ESRCH';
    }
}

/** The database's files and their sizes, the oldest name first. */
function storageFiles(dataDir: string): string {
    try {
        return readdirSync(storageDir(dataDir))
            .sort()
            .map((name) => {
                try {
                    const { size } = lstatSync(join(storageDir(dataDir), name));
                    return `${name}=${size}`;
                } catch {
                    return `${name}=?`;
                }
            })
            .join(' ');
    } catch (error) {
        return String((error as NodeJS.ErrnoException).code);
    }
}

/** When does a closing Aurora let go of each thing a new one needs? */
function watchRelease(dataDir: string, pid: number) {
    const from = Date.now();
    const released: Released = {};
    const isHeld: Record<Holder, () => boolean> = {
        lockfile: () => isThere(join(dataDir, 'user-data', 'lockfile')),
        storage: () => isStorageHeld(dataDir),
        process: () => isAlive(pid),
    };
    const watched = new Set<Holder>(['lockfile', 'storage', 'process']);
    const look = () => {
        for (const holder of [...watched]) {
            if (isHeld[holder]()) continue;
            released[holder] = Date.now() - from;
            watched.delete(holder);
        }
    };
    const calibrated = (Object.keys(isHeld) as Holder[]).every((holder) =>
        isHeld[holder]()
    );
    const timer = setInterval(look, 2);
    return {
        calibrated,
        released,
        elapsed: () => Date.now() - from,
        /** From here on, the new app holds the same two files. */
        launching: () => {
            look();
            watched.delete('lockfile');
            watched.delete('storage');
        },
        until: async (holders: readonly Holder[]) => {
            const end = Date.now() + 15_000;
            while (
                holders.some((holder) => watched.has(holder)) &&
                Date.now() < end
            )
                await pause(2);
        },
        stop: () => clearInterval(timer),
    };
}

/** Why Chromium could not open its database: its own counters say it. */
async function storageCounters(app: LaunchedElectronApp): Promise<string[]> {
    try {
        const text = await app.electronApp.evaluate(
            async ({ BrowserWindow }) => {
                const window = new BrowserWindow({ show: false });
                try {
                    await window.loadURL('chrome://histograms/');
                    return (await window.webContents.executeJavaScript(
                        'new Promise((done) => setTimeout(() => done(document.body.innerText), 2000))'
                    )) as string;
                } finally {
                    window.destroy();
                }
            }
        );
        const blocks = text
            .split(/(?=Histogram: )/)
            .filter((block) =>
                /^Histogram: \S*(LocalStorage|DomStorage|LevelDB)/.test(block)
            )
            .map((block) =>
                block
                    .replace(/-{2,}O?/g, ' ')
                    .replace(/\s+/g, ' ')
                    .slice(11, 170)
            );
        // How it opened and what failed first; the rest only if there is room.
        const tells = (block: string) =>
            /Open|Destroy|Recover|Lock|Error|Status/.test(block.split(' ')[0]);
        return blocks.length
            ? [
                  ...blocks.filter(tells),
                  ...blocks.filter((block) => !tells(block)),
              ].slice(0, 18)
            : [`no counter of the storage in ${text.length} letters`];
    } catch (error) {
        return [`no counters: ${String(error).slice(0, 150)}`];
    }
}

const readMark = (page: Page) =>
    page.evaluate(
        (key) => ({
            mark: localStorage.getItem(key),
            keys: Object.keys(localStorage).sort(),
        }),
        MARK_KEY
    );

async function relaunch(
    app: LaunchedElectronApp,
    dataDir: string,
    { round, turn }: { round: number; turn: number }
): Promise<{ app: LaunchedElectronApp; told: Relaunch }> {
    const mode = MODES[(round + turn) % MODES.length];
    const mark = randomUUID();
    await app.mainWindow.evaluate(
        ([key, value]) => localStorage.setItem(key, value),
        [MARK_KEY, mark]
    );
    await pause(turn ? 1_000 : 3_000);
    const before = await readMark(app.mainWindow);
    const pid = await app.electronApp.evaluate(() => process.pid);
    const files = [storageFiles(dataDir)];

    const watch = watchRelease(dataDir, pid);
    const closing = closeElectronApp(app).then(() => watch.elapsed());
    // Awaited below: never an unhandled rejection in the meantime.
    closing.catch(() => undefined);
    if (mode === 'early') await watch.until(['lockfile']);
    else await closing;
    if (mode === 'wait') await watch.until(['lockfile', 'storage', 'process']);
    files.push(storageFiles(dataDir));
    watch.launching();
    const launched = watch.elapsed();
    const atLaunch = { ...watch.released };

    let refused = false;
    let next: LaunchedElectronApp;
    try {
        next = await launchElectronApp(dataDir);
    } catch {
        // The old one still had the profile: this one left by itself.
        refused = true;
        await closing;
        await watch.until(['process']);
        next = await launchElectronApp(dataDir);
    }
    const ready = watch.elapsed();
    const after = await readMark(next.mainWindow);
    const closed = await closing;
    await watch.until(['process']);
    watch.stop();

    const details: string[] = [];
    let fate: Relaunch['fate'] = 'kept';
    if (after.mark !== mark) {
        files.push(storageFiles(dataDir));
        const missing = before.keys.filter((key) => !after.keys.includes(key));
        const counters = await storageCounters(next);
        // Once more, everything gone: forgotten for one session, or erased?
        const again = watchRelease(
            dataDir,
            await next.electronApp.evaluate(() => process.pid)
        );
        await closeElectronApp(next);
        await again.until(['lockfile', 'storage', 'process']);
        again.stop();
        next = await launchElectronApp(dataDir);
        const last = await readMark(next.mainWindow);
        fate = last.mark === mark ? 'back' : 'erased';
        details.push(
            `${before.keys.length} keys > ${after.keys.length} > ${last.keys.length}; still there: ${after.keys.join(' ')}`,
            `missing: ${missing.join(' ')}`,
            ...['before', 'at launch', 'after'].map(
                (when, index) => `files ${when}: ${files[index]}`
            ),
            ...counters
        );
    } else if (round === 0 && turn === 0) {
        details.push('KEPT, the counters to compare with:');
        details.push(...(await storageCounters(next)));
    }
    return {
        app: next,
        told: {
            name: `r${round}.${turn}`,
            first: turn === 0,
            mode,
            calibrated: watch.calibrated,
            launched,
            closed,
            ready,
            atLaunch,
            released: watch.released,
            refused,
            fate,
            details,
        },
    };
}

const spread = (values: readonly number[]): string => {
    const sorted = [...values].sort((a, b) => a - b);
    if (!sorted.length) return 'none';
    const at = (share: number) =>
        sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))];
    return `${sorted[0]}/${at(0.5)}/${at(0.9)}/${sorted[sorted.length - 1]}`;
};

function summary(all: readonly Relaunch[]): string[] {
    const lines: string[] = [];
    const count = (
        some: readonly Relaunch[],
        test: (one: Relaunch) => boolean
    ) => some.filter(test).length;
    for (const first of [true, false])
        for (const mode of MODES) {
            const some = all.filter(
                (one) => one.first === first && one.mode === mode
            );
            lines.push(
                `${first ? 'after the films' : 'after nothing'}, ${mode}: ${some.length} relaunches, LOST ${count(some, ({ fate }) => fate !== 'kept')} (back ${count(some, ({ fate }) => fate === 'back')}, erased ${count(some, ({ fate }) => fate === 'erased')}), refused ${count(some, ({ refused }) => refused)}`,
                `. at launch, still held: storage ${count(some, ({ atLaunch }) => atLaunch.storage === undefined)}, process ${count(some, ({ atLaunch }) => atLaunch.process === undefined)}`
            );
        }
    const whole = all.filter(
        ({ mode, released }) =>
            mode === 'wait' &&
            released.lockfile !== undefined &&
            released.storage !== undefined &&
            released.process !== undefined
    );
    const since = (pick: (one: Relaunch) => number | undefined) =>
        spread(
            whole.map((one) => (pick(one) ?? 0) - (one.released.lockfile ?? 0))
        );
    lines.push(
        `wait, ${whole.length} closes seen whole, ms after the lockfile left (least/median/90th/most): storage ${since(({ released }) => released.storage)}, process ${since(({ released }) => released.process)}, helper back ${since(({ closed }) => closed)}`,
        `the lockfile itself, ms after the close was asked: ${spread(whole.map(({ released }) => released.lockfile ?? 0))}`,
        `not calibrated: ${count(all, ({ calibrated }) => !calibrated)} of ${all.length}`
    );
    // Each loss in one line (30 at most), the first of each kind whole.
    const kindsTold = new Set<string>();
    for (const one of all
        .filter(({ details }) => details.length)
        .slice(0, 30)) {
        const told = (released: Released) =>
            `lockfile ${released.lockfile ?? 'HELD'} storage ${released.storage ?? 'HELD'} process ${released.process ?? 'HELD'}`;
        lines.push(
            `${one.name} ${one.mode} ${one.fate}: launched ${one.launched}, helper back ${one.closed}, ready ${one.ready}; at launch ${told(one.atLaunch)}; process gone ${one.released.process ?? 'never'}`
        );
        const kind = `${one.mode} ${one.fate}`;
        if (kindsTold.has(kind)) continue;
        kindsTold.add(kind);
        lines.push(...one.details.map((line) => `. ${line}`));
    }
    return lines;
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

/** The last round waits for the others and tells all. */
async function tellAll(testInfo: TestInfo): Promise<void> {
    if (testInfo.repeatEachIndex !== ROUNDS - 1) return;
    const read = () =>
        readFileSync(ROUNDS_FILE, 'utf8').split('\n').filter(Boolean);
    const end = Date.now() + 180_000;
    while (read().length < ROUNDS * RELAUNCHES && Date.now() < end)
        await pause(500);
    const all = read().map((line) => JSON.parse(line) as Relaunch);
    throw probeError(
        `RELAUNCH, ${all.length} of ${ROUNDS * RELAUNCHES} relaunches`,
        summary(all)
    );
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
        const page = app.mainWindow;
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

        // In the probe rounds only: closed and relaunched, again and again.
        if (!inRounds(testInfo)) return;
        const round = testInfo.repeatEachIndex;
        for (let turn = 0; turn < RELAUNCHES; turn++) {
            const { app: next, told } = await relaunch(app, dataDir, {
                round,
                turn,
            });
            app = next;
            appendFileSync(ROUNDS_FILE, `${JSON.stringify(told)}\n`);
        }
    } finally {
        await closeElectronApp(app);
    }
    await tellAll(testInfo);
});
