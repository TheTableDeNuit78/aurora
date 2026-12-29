import type { APIRequestContext, Locator, Page } from '@playwright/test';
import {
    channelItemByTitle,
    clickCategoryByNameExact,
    clickFirstGridListCard,
    closeElectronApp,
    defaultXtreamPassword,
    defaultXtreamUsername,
    expect,
    goToDashboard,
    launchElectronApp,
    addXtreamPortal,
    openOldAddress,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
    type LaunchedElectronApp,
} from './electron-test-fixtures';
import {
    fetchXtreamEpgFixture,
    fetchXtreamVodFixture,
} from './portal-mock-fixtures';
import {
    fulfillRange,
    routePlayableStreams,
    startAndConfirmPlayback,
} from './playable-stream-fixture';
import {
    emulateFocusAgain,
    expectPageHidden,
    showRealWindowState,
} from './real-window-state.fixture';
import { makeFilmWithSound } from './sound-film.fixture';
import {
    configureLiveFormat,
    expectLiveFormatPlaying,
} from './xtream-live-format.fixture';

// 4b-1 a — the PC's mini-player (notes/maquettes-validees/mini.html, frame 1;
// Hugo, 17 Nov 2026 at 13:22: « Idée 2 — Le mini qu'on pose où l'on veut »,
// « je veux vraiment le visuel de la maquette a 100% »; C559 1 A): a film
// that plays in its page goes on, small, when the page is left by another
// way than its Back (the top bar, a link: the Back closes the player first,
// S2-3b), in a corner of the area under the top bar — bottom right at
// first, 28 px from its edges, 392 px wide. Held by its picture it moves to
// the corner aimed at; its grip makes it bigger; both are kept for the next
// time. « Agrandir » brings its page back, ✕ stops it. The same <video>
// throughout: nothing reloads.

const MARGIN = 28;
const WIDTH = 392;
const ROW = 56;
const KEY = 'aurora:mini-lecteur-pc';
const credentials = {
    username: defaultXtreamUsername,
    password: defaultXtreamPassword,
};

// The `debut` portal (xtream-mock-server `aurora-scenarios.ts`): two
// categories of Direct, « Global Headlines » on air on « Timezone News »,
// whose live .ts loops a real local MPEG-TS clip (no Internet).
const LIVE_CREDENTIALS = { username: 'debut', password: 'debut' };
const LIVE_CHANNEL = 'Timezone News';
const LIVE_ON_AIR = 'Global Headlines';
/** Its other category of Direct (`data-store.ts`). */
const LIVE_OTHER_CATEGORY = 'Overflow Live';

// 4b-1 b — the mini out of the app (mini.html, frame 2: « quand on réduit
// Aurora ou qu'on passe à une autre fenêtre, le mini sort de l'app et flotte
// au-dessus de Windows »): a little window of 400 × 316, frameless, over the
// other windows, at the bottom right of Aurora's screen 24 px from the edges
// of its work area (mini.html:154). Its picture is Aurora's own <video>,
// which goes on playing — and decoding — while Aurora is reduced.
const FLOAT_WIDTH = 400;
const FLOAT_HEIGHT = 316;
const FLOAT_MARGIN = 24;

interface Rect {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
}

/**
 * A part of the mini by its `data-testid`: this suite's `getByTestId` reads
 * `data-test-id` (playwright.config.ts `testIdAttribute`), which the mini's
 * parts do not carry — it would find nothing, and a `toHaveCount(0)` would
 * pass whatever the page shows.
 */
const miniPart = (page: Page, id: string): Locator =>
    page.locator(`[data-testid="${id}"]`);

/** A part of the little window out of the app (4b-1 b), the same way. */
const floatPart = (float: Page, id: string): Locator =>
    float.locator(`[data-testid="${id}"]`);

/** A button's spoken name as it is now (« Pause » or « Play »…). */
async function labelOf(button: Locator): Promise<string> {
    return (await button.getAttribute('aria-label')) ?? '';
}

const miniShell = (page: Page): Locator =>
    page.locator(
        'app-portal-inline-player.portal-inline-player--mini-desktop .player-shell'
    );

/** Direct's player once it is the mini (`live-player-desktop.scss`). */
const liveMiniShell = (page: Page): Locator =>
    page.locator('.video-player.live-player-desktop--mini');

/** The whole mini for this width: 16/9 inside its border, then its row. */
const heightFor = (width: number): number => ((width - 2) * 9) / 16 + ROW + 2;

async function rectOf(locator: Locator): Promise<Rect> {
    const box = await locator.boundingBox();
    if (!box) {
        throw new Error('not on screen');
    }
    return box;
}

/** The bottom of the app's top bar: the mini's area starts under it. */
async function areaTop(page: Page): Promise<number> {
    const bar = await rectOf(
        page.locator('app-workspace-shell-header').first()
    );
    return bar.y + bar.height;
}

/** Settles there, its slide over (transition of 0.22 s). */
async function expectMiniAt(
    page: Page,
    expected: () => Promise<Rect>,
    shell: Locator = miniShell(page)
): Promise<void> {
    await expect
        .poll(
            async () => {
                const actual = await rectOf(shell);
                const want = await expected();
                return Math.max(
                    Math.abs(actual.x - want.x),
                    Math.abs(actual.y - want.y),
                    Math.abs(actual.width - want.width),
                    Math.abs(actual.height - want.height)
                );
            },
            { timeout: 10_000 }
        )
        .toBeLessThanOrEqual(1);
}

/** The film's (or channel's) own <video>, marked once: the mini keeps it. */
async function markVideo(
    page: Page,
    selector = 'app-portal-inline-player video'
): Promise<void> {
    await page.evaluate((query) => {
        const video = document.querySelector(query);
        if (!video) {
            throw new Error('no video');
        }
        video.setAttribute('data-e2e-mini', 'same');
        Reflect.set(window, '__e2eEmptied', 0);
        video.addEventListener('emptied', () =>
            Reflect.set(
                window,
                '__e2eEmptied',
                Number(Reflect.get(window, '__e2eEmptied')) + 1
            )
        );
    }, selector);
}

/**
 * The film of these e2e is the VP8 WebM of `playable-stream-fixture.ts`:
 * 30 s, which does not loop (episode.webm, 60 frames, 2 a second). A long
 * journey would reach its end, and the film would stop going on: within
 * 10 s of its end, the marked <video> goes back to its first second — a
 * seek, not a reload (no `emptied`), the whole clip already in its buffer.
 * A channel (no end: `duration` is Infinity) is left alone.
 */
async function keepFromTheEnd(page: Page): Promise<void> {
    await page.evaluate(
        () =>
            new Promise<void>((resolve) => {
                const video = document.querySelector<HTMLVideoElement>(
                    'video[data-e2e-mini="same"]'
                );
                if (
                    !video ||
                    !Number.isFinite(video.duration) ||
                    video.currentTime < video.duration - 10
                ) {
                    resolve();
                    return;
                }
                video.addEventListener('seeked', () => resolve(), {
                    once: true,
                });
                video.currentTime = 1;
            })
    );
}

/** The marked <video>, never reloaded, and its time going on. */
async function expectSameVideoPlaying(page: Page): Promise<void> {
    await expect(page.locator('video[data-e2e-mini="same"]')).toHaveCount(1);
    await keepFromTheEnd(page);
    expect(await page.evaluate(() => Reflect.get(window, '__e2eEmptied'))).toBe(
        0
    );
    const time = () =>
        page.evaluate(
            () =>
                document.querySelector<HTMLVideoElement>(
                    'video[data-e2e-mini="same"]'
                )?.currentTime ?? -1
        );
    const before = await time();
    await expect.poll(time, { timeout: 10_000 }).toBeGreaterThan(before + 0.5);
}

async function playFirstFilm(page: Page, category: string): Promise<void> {
    await page.getByRole('link', { name: 'Movies', exact: true }).click();
    await clickCategoryByNameExact(page, category);
    await clickFirstGridListCard(page);
    await startAndConfirmPlayback(
        page,
        async () => {
            const play = page.locator('button.play-btn').first();
            await expect(play).toBeVisible({ timeout: 20_000 });
            await play.click();
        },
        1
    );
    await expect(
        page.locator('app-portal-inline-player app-web-player-view')
    ).toHaveCount(1);
}

/** A mouse gesture in small steps, as a hand moves it. */
async function pull(
    page: Page,
    from: { x: number; y: number },
    to: { x: number; y: number },
    whileHeld?: () => Promise<void>
): Promise<void> {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 12 });
    await whileHeld?.();
    await page.mouse.up();
}

/**
 * The film to the mini of frame 1: played in its page, left by the bar.
 * `film`: another one than the silent clip of `routePlayableStreams`.
 */
async function filmInTheMini(
    page: Page,
    request: APIRequestContext,
    film?: Buffer
): Promise<void> {
    const vod = await fetchXtreamVodFixture(request, credentials);
    await page.setViewportSize({ width: 1600, height: 900 });
    await routePlayableStreams(page);
    if (film) {
        await page.route(
            (url) => url.pathname.startsWith('/movie/'),
            (route) => fulfillRange(route, film, 'video/webm')
        );
    }
    await addXtreamPortal(page);
    await waitForXtreamWorkspaceReady(page);
    await playFirstFilm(page, vod.categoryName);
    await markVideo(page);
    await goToDashboard(page);
    await expect(miniPart(page, 'mini-desktop')).toBeVisible();
    await expectSameVideoPlaying(page);
}

interface Played {
    readonly time: number;
    readonly frames: number;
}

/** The marked <video>: its time, and the frames it has decoded. */
async function played(page: Page): Promise<Played> {
    return page.evaluate(() => {
        const video = document.querySelector<HTMLVideoElement>(
            'video[data-e2e-mini="same"]'
        );
        if (!video) {
            throw new Error('no video');
        }
        return {
            time: video.currentTime,
            frames: video.getVideoPlaybackQuality().totalVideoFrames,
        };
    });
}

/**
 * Two seconds of the film: the frames decoded meanwhile, and how many per
 * second played (Aurora reduced, a throttled or dropped video track decodes
 * few or none while its time goes on). The clip has 2 frames a second: about
 * 4 in two seconds, so « at least half the rate in front » still holds when
 * a window catches one frame less, and fails at two or fewer.
 */
async function twoSecondsPlayed(
    page: Page
): Promise<{ readonly frames: number; readonly rate: number }> {
    await keepFromTheEnd(page);
    const before = await played(page);
    await expect
        .poll(async () => (await played(page)).time, { timeout: 15_000 })
        .toBeGreaterThan(before.time + 2);
    const after = await played(page);
    const frames = after.frames - before.frames;
    return { frames, rate: frames / (after.time - before.time) };
}

/** The film's own second, as the little window writes it (« 0:12 / 0:30 »). */
async function secondShown(float: Page): Promise<number> {
    const shown = await floatPart(float, 'mini-float-time').innerText();
    const [minutes, seconds] = shown.split(' / ')[0].split(':').map(Number);
    return minutes * 60 + seconds;
}

/** What the main process sees of the little window and of Aurora's. */
interface FloatSeen {
    readonly onTop: boolean;
    readonly visible: boolean;
    readonly focused: boolean;
    readonly bounds: Rect;
    readonly workArea: Rect;
    readonly auroraReduced: boolean;
}

async function floatSeen(app: LaunchedElectronApp): Promise<FloatSeen> {
    return app.electronApp.evaluate(({ BrowserWindow, screen }) => {
        const windows = BrowserWindow.getAllWindows();
        const float = windows.find(
            (win) => win.webContents.getURL() === 'about:blank'
        );
        const aurora = windows.find((win) => win !== float);
        if (!float || !aurora) {
            throw new Error(`${windows.length} window(s), no little one`);
        }
        return {
            onTop: float.isAlwaysOnTop(),
            visible: float.isVisible(),
            focused: float.isFocused(),
            bounds: float.getBounds(),
            workArea: screen.getDisplayMatching(aurora.getBounds()).workArea,
            auroraReduced: aurora.isMinimized(),
        };
    });
}

/**
 * The little window pulled to 640 px wide, a few pixels too high, then let go
 * (Electron's own event: the tests hold no real edge). Gives its size then.
 */
async function pullFloatBigger(app: LaunchedElectronApp): Promise<Rect> {
    const inFloat = (step: 'pull' | 'let go') =>
        app.electronApp.evaluate(({ BrowserWindow }, what) => {
            const float = BrowserWindow.getAllWindows().find(
                (win) => win.webContents.getURL() === 'about:blank'
            );
            if (!float) {
                throw new Error('no little window');
            }
            const { x, y } = float.getBounds();
            if (what === 'pull') {
                float.setBounds({
                    x: x - 240,
                    y: y - 140,
                    width: 640,
                    height: 456,
                });
            } else {
                float.emit('resized');
            }
        }, step);
    await inFloat('pull');
    await expect
        .poll(async () => (await floatSeen(app)).bounds.width)
        .toBe(640);
    await inFloat('let go');
    await expect
        .poll(async () => (await floatSeen(app)).bounds.height)
        .toBe(449);
    return (await floatSeen(app)).bounds;
}

/** The main process tells Aurora's page where the mouse is (idea 2). */
async function tellPointer(
    app: LaunchedElectronApp,
    over: boolean
): Promise<void> {
    await app.electronApp.evaluate(({ BrowserWindow }, told) => {
        BrowserWindow.getAllWindows()
            .find((win) => win.webContents.getURL() !== 'about:blank')
            ?.webContents.send('WINDOW:MINI_FLOAT_POINTER', told);
    }, over);
}

/** Aurora's own window (the one that is not about:blank) is reduced. */
async function auroraReduced(app: LaunchedElectronApp): Promise<boolean> {
    return app.electronApp.evaluate(({ BrowserWindow }) => {
        const aurora = BrowserWindow.getAllWindows().find(
            (win) => win.webContents.getURL() !== 'about:blank'
        );
        if (!aurora) {
            throw new Error('no Aurora window');
        }
        return aurora.isMinimized();
    });
}

/**
 * Aurora reduced, as by its title bar's button: the little window opens, and
 * Aurora's page is hidden — as for him, where Chromium may slow it down or
 * stop its picture (`real-window-state.fixture.ts`: under Playwright's
 * emulated focus it stays « visible », and the little window never opens).
 * Awaited from before that focus is let go: another worker's window may be
 * in front, and Aurora is then already left.
 */
async function reduceAurora(app: LaunchedElectronApp): Promise<Page> {
    const page = app.mainWindow;
    const opened = app.electronApp.waitForEvent('window', { timeout: 15_000 });
    await app.electronApp.evaluate(({ BrowserWindow }) => {
        BrowserWindow.getAllWindows()
            .find((win) => win.webContents.getURL() !== 'about:blank')
            ?.focus();
    });
    await showRealWindowState(page);
    await app.electronApp.evaluate(({ BrowserWindow }) => {
        BrowserWindow.getAllWindows()
            .find((win) => win.webContents.getURL() !== 'about:blank')
            ?.minimize();
    });
    const float = await opened;
    await expectPageHidden(page);
    await expect(floatPart(float, 'mini-float-toggle')).toBeVisible();
    return float;
}

test.describe("The PC's mini-player (4b-1)", () => {
    test('a film left while it plays goes on small, moves, grows, comes back and stops', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(240_000);
        await resetMockServers(request, ['xtream']);
        const vod = await fetchXtreamVodFixture(request, credentials);
        let app = await launchElectronApp(dataDir);

        try {
            const page = app.mainWindow;
            await page.setViewportSize({ width: 1600, height: 900 });
            await routePlayableStreams(page);
            await addXtreamPortal(page);
            await waitForXtreamWorkspaceReady(page);

            await playFirstFilm(page, vod.categoryName);
            const filmUrl = page.url();
            await markVideo(page);

            // Left by the bar: the mini, bottom right, the same film going on.
            await goToDashboard(page);
            await expect(miniPart(page, 'mini-desktop')).toBeVisible();
            const bottomRight = async (): Promise<Rect> => ({
                x: 1600 - MARGIN - WIDTH,
                y: 900 - MARGIN - heightFor(WIDTH),
                width: WIDTH,
                height: heightFor(WIDTH),
            });
            await expectMiniAt(page, bottomRight);
            await expectSameVideoPlaying(page);
            await expect(miniPart(page, 'mini-title')).toHaveText(/\S/);
            await expect(miniPart(page, 'mini-live')).toHaveCount(0);
            await page.mouse.move(800, 300);
            await page.screenshot({
                path: test.info().outputPath('mini-pc-1600.png'),
            });

            // Its row: pause, then play again.
            const paused = () =>
                page.evaluate(
                    () =>
                        document.querySelector<HTMLVideoElement>(
                            'video[data-e2e-mini="same"]'
                        )?.paused
                );
            await miniPart(page, 'mini-toggle').click();
            await expect.poll(paused).toBe(true);
            await miniPart(page, 'mini-toggle').click();
            await expect.poll(paused).toBe(false);

            // Held by its picture toward the top left: the four guides, the
            // nearest aimed at and named; let go, it settles there.
            const picture = await rectOf(
                miniPart(page, 'mini-desktop').locator('.mini-desk__picture')
            );
            const grab = {
                x: picture.x + picture.width / 2,
                y: picture.y + picture.height / 2,
            };
            await pull(
                page,
                grab,
                { x: grab.x - 1100, y: grab.y - 520 },
                async () => {
                    await expect(page.locator('.mini-desk-guide')).toHaveCount(
                        4
                    );
                    await expect(
                        miniPart(page, 'mini-guide-top-left')
                    ).toHaveClass(/mini-desk-guide--aimed/);
                    await expect(miniPart(page, 'mini-drop-label')).toHaveText(
                        'drop here: top left'
                    );
                    await expect(miniShell(page)).toHaveClass(
                        /player-shell--lifted/
                    );
                    await page.screenshot({
                        path: test.info().outputPath('mini-pc-glisse-1600.png'),
                    });
                }
            );
            await expect(page.locator('.mini-desk-guide')).toHaveCount(0);
            const top = await areaTop(page);
            const topLeft = (width: number) => async (): Promise<Rect> => ({
                x: MARGIN,
                y: top + MARGIN,
                width,
                height: heightFor(width),
            });
            await expectMiniAt(page, topLeft(WIDTH));
            await expectSameVideoPlaying(page);

            // Its grip, facing the middle: bigger, its corner kept.
            const grip = await rectOf(miniPart(page, 'mini-resize'));
            const from = {
                x: grip.x + grip.width / 2,
                y: grip.y + grip.height / 2,
            };
            await pull(page, from, { x: from.x + 160, y: from.y + 90 });
            await expect
                .poll(async () => (await rectOf(miniShell(page))).width)
                .toBeGreaterThan(WIDTH + 100);
            const grown = (await rectOf(miniShell(page))).width;
            await expectMiniAt(page, topLeft(grown));
            expect(
                JSON.parse(
                    (await page.evaluate(
                        (key) => localStorage.getItem(key),
                        KEY
                    )) ?? 'null'
                )
            ).toEqual({ corner: 'top-left', width: Math.round(grown) });

            // « Agrandir »: its page again, the same film playing in it.
            await miniPart(page, 'mini-expand').click();
            await page.waitForURL(filmUrl);
            await expect(miniPart(page, 'mini-desktop')).toHaveCount(0);
            await expect(
                page.locator('app-portal-inline-player app-web-player-view')
            ).toHaveCount(1);
            await expectSameVideoPlaying(page);

            // Left again: where it was put, at its size.
            await goToDashboard(page);
            await expect(miniPart(page, 'mini-desktop')).toBeVisible();
            await expectMiniAt(page, topLeft(Math.round(grown)));
            await expectSameVideoPlaying(page);

            // The sheet kept aside offers no Back of its own on the page
            // shown (no pill; Escape leaves the film playing): Alt+← is the
            // history's, and brings its page back, the same film big.
            await expect(page.getByTestId('workspace-header-back')).toHaveCount(
                0
            );
            await page.keyboard.press('Escape');
            await expect(miniPart(page, 'mini-desktop')).toBeVisible();
            await page.keyboard.press('Alt+ArrowLeft');
            await page.waitForURL(filmUrl);
            await expect(miniPart(page, 'mini-desktop')).toHaveCount(0);
            await expectSameVideoPlaying(page);
            await goToDashboard(page);
            await expect(miniPart(page, 'mini-desktop')).toBeVisible();
            await expectMiniAt(page, topLeft(Math.round(grown)));

            // ✕: it stops, nothing left playing, the page stays.
            await miniPart(page, 'mini-close').click();
            await expect(page.locator('app-portal-inline-player')).toHaveCount(
                0
            );
            await expect(page.locator('video')).toHaveCount(0);
            await expect(page).toHaveURL(/\/workspace\/dashboard$/);

            // Kept from one session to the next.
            await closeElectronApp(app);
            app = await launchElectronApp(dataDir);
            expect(
                JSON.parse(
                    (await app.mainWindow.evaluate(
                        (key) => localStorage.getItem(key),
                        KEY
                    )) ?? 'null'
                )
            ).toEqual({ corner: 'top-left', width: Math.round(grown) });
        } finally {
            await closeElectronApp(app);
        }
    });

    test('a channel of Direct left while it plays: its programme on air, the channel, the « Direct » pill; played again, left, then Direct again: its guide on the programme on air, the bar with its guide button, its channel lit in its category', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(240_000);
        await resetMockServers(request, ['xtream']);
        const fixture = await fetchXtreamEpgFixture(request, LIVE_CREDENTIALS);
        const app = await launchElectronApp(dataDir);

        try {
            const page = app.mainWindow;
            await page.setViewportSize({ width: 1600, height: 900 });
            await configureLiveFormat(page, 'html5', 'ts');
            await addXtreamPortal(page, LIVE_CREDENTIALS);
            await waitForXtreamWorkspaceReady(page);

            await page.getByTestId('bar-tab-live').click();
            await clickCategoryByNameExact(page, fixture.categoryName);
            const row = channelItemByTitle(page, LIVE_CHANNEL).first();
            await expect(row).toBeVisible({ timeout: 20_000 });
            await row.click();
            await expectLiveFormatPlaying(page, 'html5');
            await markVideo(page, '.video-player video');

            // Another category of Direct is the same page: the channel plays
            // on in it, no mini. « Agrandir » comes back to this address, the
            // category browsed (`MiniPlayerService.followPage`).
            await clickCategoryByNameExact(page, LIVE_OTHER_CATEGORY);
            await expect(miniPart(page, 'mini-desktop')).toHaveCount(0);
            await expectSameVideoPlaying(page);
            const liveUrl = page.url();

            // Left by the bar: the mini, bottom right — the programme on air
            // as its title, the channel under it, its time, the « Direct »
            // pill (mini.html, frame 1, l. 127-135).
            await goToDashboard(page);
            const mini = miniPart(page, 'mini-desktop');
            await expect(mini).toBeVisible();
            await expectMiniAt(
                page,
                async () => ({
                    x: 1600 - MARGIN - WIDTH,
                    y: 900 - MARGIN - heightFor(WIDTH),
                    width: WIDTH,
                    height: heightFor(WIDTH),
                }),
                liveMiniShell(page)
            );
            await expectSameVideoPlaying(page);
            await expect(miniPart(page, 'mini-live')).toBeVisible();
            await expect(miniPart(page, 'mini-title')).toHaveText(LIVE_ON_AIR);
            await expect(miniPart(page, 'mini-line')).toHaveText(LIVE_CHANNEL);
            // The programme's time by the clock, never the stream's own.
            await expect(miniPart(page, 'mini-time')).toHaveText(
                /^\d+:\d{2}(:\d{2})? \/ \d+:\d{2}(:\d{2})?$/
            );
            await page.mouse.move(800, 300);
            await page.screenshot({
                path: test.info().outputPath('mini-pc-direct-1600.png'),
            });

            // « Agrandir »: Direct again, the same channel playing in it.
            await miniPart(page, 'mini-expand').click();
            await page.waitForURL(liveUrl);
            await expect(mini).toHaveCount(0);
            await expectSameVideoPlaying(page);

            // Left again, then Alt+←: Direct's own Back (S2-3a, which stops
            // the channel in its page) stands aside for the mini — the
            // history's brings Direct back, the same channel big
            // (aurora-live-back.e2e.ts).
            await goToDashboard(page);
            await expect(mini).toBeVisible();
            await page.keyboard.press('Alt+ArrowLeft');
            await page.waitForURL(liveUrl);
            await expect(mini).toHaveCount(0);
            await expectSameVideoPlaying(page);

            // Left once more, then ✕: the channel stops, nothing left playing.
            await goToDashboard(page);
            await expect(mini).toBeVisible();
            await miniPart(page, 'mini-close').click();
            await expect(page.locator('video')).toHaveCount(0);
            await expect(page).toHaveURL(/\/workspace\/dashboard$/);

            // 3R-DIRECT-RETOUR-BANDE-GUIDE-VIDE-F4 and
            // 3R-DIRECT-RETOUR-BOUTON-GUIDE-PARTI-F4 (Hugo, 20 Dec 2026): the
            // page kept aside came back with its guide strip at the far left,
            // empty, and without the bar's guide button. Its own test before,
            // from the same portal and channel: here the channel is played
            // again, one launch less (the hunt for tests, 22 Dec 2026).
            await page.getByTestId('bar-tab-live').click();
            const otherCategoryId = await page
                .locator('app-workspace-context-panel .category-item:visible')
                .filter({ hasText: LIVE_OTHER_CATEGORY })
                .first()
                .getAttribute('data-category-id');
            await clickCategoryByNameExact(page, fixture.categoryName);
            await expect(row).toBeVisible({ timeout: 20_000 });
            await row.click();
            await expectLiveFormatPlaying(page, 'html5');
            await markVideo(page, '.video-player video');

            const onAir = page.locator(
                'app-live-stream-layout app-epg-timeline .epg-timeline__block.is-now'
            );
            const guideButton = page.getByTestId('xtream-epg-guide');
            await expect(onAir).toBeInViewport({ ratio: 0.5 });
            await expect(guideButton).toBeEnabled();

            // Back by the bar's own tab, then by « Agrandir ».
            for (const back of [
                () => page.getByTestId('bar-tab-live').click(),
                () => miniPart(page, 'mini-expand').click(),
            ]) {
                await goToDashboard(page);
                await expect(mini).toBeVisible();
                await expect(guideButton).toHaveCount(0);
                await back();
                await expect(mini).toHaveCount(0);
                await expectSameVideoPlaying(page);
                await expect(guideButton).toBeEnabled();
                await expect(onAir).toBeInViewport({ ratio: 0.5 });
            }
            // DEFAUT-CHAINE-PAS-SURLIGNEE-APRES-AGRANDIR (24 Dec 2026): by
            // Films, whose page empties the selection it shares with Direct.
            // The channel playing was no longer lit, and its list had gone
            // from its category to « All Items ».
            const lit = page.locator(
                'app-live-stream-layout [data-test-id="channel-item"].active'
            );
            const listed = page.locator(
                'app-live-stream-layout .sidebar .category-title'
            );
            await expect(lit).toContainText(LIVE_CHANNEL);
            await expect(listed).toHaveText(fixture.categoryName);
            await page
                .getByRole('link', { name: 'Movies', exact: true })
                .click();
            await expect(mini).toBeVisible();
            await expect(page.locator('app-category-content-view')).toHaveCount(
                1
            );
            await expect(page.locator('app-live-stream-layout')).toHaveCount(0);
            await miniPart(page, 'mini-expand').click();
            await expect(mini).toHaveCount(0);
            await expectSameVideoPlaying(page);
            await expect(onAir).toBeInViewport({ ratio: 0.5 });
            await page.mouse.move(800, 300);
            await page.screenshot({
                path: test.info().outputPath('direct-retour-films-1600.png'),
            });
            await expect(lit).toContainText(LIVE_CHANNEL);
            await expect(lit).toBeInViewport();
            await expect(listed).toHaveText(fixture.categoryName);

            // Another page of Direct opened meanwhile, its own guide button
            // on the bar: leaving it never takes the button of the page
            // kept aside (the exe did, 15:09: the tab opened a second page).
            const address = new URL(page.url()).pathname;
            const direct = address.slice(
                address.indexOf('/workspace'),
                address.lastIndexOf('/live') + '/live'.length
            );
            await goToDashboard(page);
            await expect(mini).toBeVisible();
            await openOldAddress(page, `${direct}/${otherCategoryId}`);
            await expect(guideButton).toBeVisible();
            await expect(mini).toBeVisible();
            await miniPart(page, 'mini-expand').click();
            await expect(mini).toHaveCount(0);
            await expectSameVideoPlaying(page);
            await expect(guideButton).toBeEnabled();
            await expect(onAir).toBeInViewport({ ratio: 0.5 });
            await page.screenshot({
                path: test.info().outputPath('direct-retour-1600.png'),
            });

            // The button opens the guide, as before the page was left.
            await guideButton.click();
            await expect(page.locator('app-epg-guide')).toBeVisible();
        } finally {
            await closeElectronApp(app);
        }
    });

    test('Aurora reduced: the mini goes out of the app, over the other windows, and plays on; reduced again, ✕ in the little window stops the film, no mini left', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(240_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);

        try {
            const page = app.mainWindow;
            await filmInTheMini(page, request);
            await expect(miniPart(page, 'mini-title')).toHaveText(/\S/);
            const title = (
                await miniPart(page, 'mini-title').innerText()
            ).trim();
            const shown = await twoSecondsPlayed(page);
            expect(shown.frames).toBeGreaterThan(0);

            // Reduced: the little window, bottom right of Aurora's screen,
            // 24 px from its work area's edges, over the other windows,
            // shown without taking the focus (mini.html:154).
            const float = await reduceAurora(app);
            await expect(float).toHaveTitle('Aurora');
            const seen = await floatSeen(app);
            expect(seen.auroraReduced).toBe(true);
            expect(seen.visible).toBe(true);
            expect(seen.onTop).toBe(true);
            expect(seen.focused).toBe(false);
            const { bounds, workArea } = seen;
            const want = {
                x: workArea.x + workArea.width - FLOAT_WIDTH - FLOAT_MARGIN,
                y: workArea.y + workArea.height - FLOAT_HEIGHT - FLOAT_MARGIN,
                width: FLOAT_WIDTH,
                height: FLOAT_HEIGHT,
            };
            expect(
                Math.max(
                    Math.abs(bounds.x - want.x),
                    Math.abs(bounds.y - want.y),
                    Math.abs(bounds.width - want.width),
                    Math.abs(bounds.height - want.height)
                )
            ).toBeLessThanOrEqual(1);

            // What it shows: the film's title, no « Direct » pill, its time.
            await expect(floatPart(float, 'mini-float-title')).toHaveText(
                title
            );
            await expect(floatPart(float, 'mini-float-live')).toBeHidden();
            await expect(floatPart(float, 'mini-float-picture')).toBeVisible();
            await expect(floatPart(float, 'mini-float-time')).toHaveText(
                /^\d+:\d{2}(:\d{2})? \/ \d+:\d{2}(:\d{2})?$/
            );
            await expect(floatPart(float, 'mini-float-open-app')).toHaveText(
                'Open Aurora'
            );

            // The key point: Aurora reduced, its <video> goes on AND decodes
            // — at least half the frames per second it decoded in front —,
            // never reloaded (a provider grants one connection).
            const hidden = await twoSecondsPlayed(page);
            expect(hidden.frames).toBeGreaterThan(0);
            expect(hidden.rate).toBeGreaterThan(shown.rate / 2);
            await expectSameVideoPlaying(page);

            // The little window as he sees it (mini.html l. 154-184;
            // CAPTURE_PNG puts it in notes/captures-cases/ for the passage).
            await float.screenshot({
                path:
                    process.env['CAPTURE_PNG'] ||
                    test.info().outputPath('mini-pc-flottant.png'),
            });

            // Idea 2: on its picture, ten seconds back and on, while the
            // mouse is over it; a film alone has nothing after it, and this
            // one no subtitles.
            const forward = floatPart(float, 'mini-float-forward');
            const extras = forward.locator('..');
            await expect(extras).toHaveCSS('opacity', '0');
            await tellPointer(app, true);
            await expect(extras).toHaveCSS('opacity', '1');
            await expect(floatPart(float, 'mini-float-next')).toBeHidden();
            await expect(floatPart(float, 'mini-float-subtitles')).toBeHidden();
            await float.screenshot({
                path: test.info().outputPath('mini-pc-flottant-souris.png'),
            });
            await tellPointer(app, false);
            await expect(extras).toHaveCSS('opacity', '0');

            // The pin: let go behind the other windows, then on top again.
            const pin = floatPart(float, 'mini-float-pin');
            await expect(pin).toHaveAttribute('aria-pressed', 'true');
            await expect(pin).toHaveText('Always on top');
            await pin.click();
            await expect(pin).toHaveAttribute('aria-pressed', 'false');
            await expect
                .poll(async () => (await floatSeen(app)).onTop)
                .toBe(false);
            await pin.click();
            await expect(pin).toHaveAttribute('aria-pressed', 'true');
            await expect
                .poll(async () => (await floatSeen(app)).onTop)
                .toBe(true);

            // Its ⏸: Aurora's <video> paused, then playing again.
            const video = () =>
                page.evaluate(() => {
                    const own = document.querySelector<HTMLVideoElement>(
                        'video[data-e2e-mini="same"]'
                    );
                    return { paused: own?.paused, muted: own?.muted };
                });
            const toggle = floatPart(float, 'mini-float-toggle');
            await expect(toggle).toHaveAttribute('aria-label', /\S/);
            const playingLabel = await labelOf(toggle);
            await toggle.click();
            await expect.poll(async () => (await video()).paused).toBe(true);
            await expect(toggle).toHaveAttribute('aria-label', /\S/);
            await expect(toggle).not.toHaveAttribute(
                'aria-label',
                playingLabel
            );
            await toggle.click();
            await expect.poll(async () => (await video()).paused).toBe(false);
            await expect(toggle).toHaveAttribute('aria-label', playingLabel);

            // Windows + L (idea 31), said by Windows to Electron: the film
            // waits, in the little window too; its button starts it again.
            await app.electronApp.evaluate(({ powerMonitor }) =>
                powerMonitor.emit('lock-screen')
            );
            await expect.poll(async () => (await video()).paused).toBe(true);
            await expect(toggle).not.toHaveAttribute(
                'aria-label',
                playingLabel
            );
            await toggle.click();
            await expect.poll(async () => (await video()).paused).toBe(false);
            await expect(toggle).toHaveAttribute('aria-label', playingLabel);

            // The sound: Aurora's <video> muted, the button pressed.
            const sound = floatPart(float, 'mini-float-sound');
            await expect(sound).toHaveAttribute('aria-pressed', 'false');
            await sound.click();
            await expect.poll(async () => (await video()).muted).toBe(true);
            await expect(sound).toHaveAttribute('aria-pressed', 'true');

            // Idea 2 — ten seconds on, then back, in Aurora's own film, by
            // the time the little window writes: the clip has no sound, so the
            // PC's relay plays the film, and each jump starts its <video>
            // again from 0.
            const at = () => secondShown(float);
            await page.evaluate(() => {
                const own = document.querySelector<HTMLVideoElement>(
                    'video[data-e2e-mini="same"]'
                );
                if (own) own.currentTime = 1;
            });
            await expect.poll(at).toBeLessThan(5);
            const start = await at();
            await forward.click();
            await expect
                .poll(at, { timeout: 15_000 })
                .toBeGreaterThanOrEqual(start + 10);
            const further = await at();
            await floatPart(float, 'mini-float-back').click();
            await expect
                .poll(at, { timeout: 15_000 })
                .toBeLessThan(further - 5);
            // Its sound cut and Aurora reduced, the film goes on from there.
            await expect
                .poll(async () => (await played(page)).time, {
                    timeout: 15_000,
                })
                .toBeGreaterThan(3);
            // The two jumps loaded it again; from here on, nothing may.
            await page.evaluate(() => Reflect.set(window, '__e2eEmptied', 0));
            // Pulled bigger: the picture alone grows, whole; the top and the
            // row stay as drawn.
            const pulled = await pullFloatBigger(app);
            const drawn = async () =>
                Promise.all(
                    [
                        float.locator('.haut'),
                        floatPart(float, 'mini-float-picture'),
                        float.locator('.rangee'),
                    ].map(async (part) =>
                        Math.round((await rectOf(part)).height)
                    )
                );
            await expect.poll(drawn).toEqual([38, 353, 56]);
            await forward.hover();
            await expect(extras).toHaveCSS('opacity', '1');
            await float.screenshot({
                path: test.info().outputPath('mini-pc-flottant-640.png'),
            });

            // « Open Aurora »: Aurora back in front, the little window gone,
            // the mini back in the app, the same film going on.
            const gone = float.waitForEvent('close');
            await floatPart(float, 'mini-float-open-app').click();
            await expect.poll(() => auroraReduced(app)).toBe(false);
            await emulateFocusAgain(page);
            await gone;
            await expect(miniPart(page, 'mini-desktop')).toBeVisible();
            await expectSameVideoPlaying(page);

            // Reduced again, then ✕ in the little window: the film stops, no
            // mini left. Its own test before, from the same film in the mini:
            // one launch less (the hunt for tests, 22 Dec 2026).
            const again = await reduceAurora(app);
            // Idea 2: as big as he left it, and where.
            expect((await floatSeen(app)).bounds).toEqual(pulled);
            const closed = again.waitForEvent('close');
            await floatPart(again, 'mini-float-close').click();
            await closed;
            await expect(page.locator('app-portal-inline-player')).toHaveCount(
                0,
                { timeout: 10_000 }
            );
            await expect(page.locator('video')).toHaveCount(0);
            await expect(miniPart(page, 'mini-desktop')).toHaveCount(0);
        } finally {
            await closeElectronApp(app);
        }
    });

    // Chromium, its page hidden, stops a film nobody has heard, and after
    // 10 s drops the picture of one that has a sound — unless it was drawn
    // in the last 5 s (`WebMediaPlayerImpl::ShouldPausePlaybackWhenHidden`,
    // `DisableVideoTrackIfNeeded`). The little window draws it: at once, and
    // again while it is paused (`MINI_FLOAT_REDRAW_MS`).
    test('Aurora reduced, a muted film paused past the tenth second in the little window: its picture goes on with its sound', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(240_000);
        await resetMockServers(request, ['xtream']);
        const film = makeFilmWithSound();
        const app = await launchElectronApp(dataDir);

        try {
            const page = app.mainWindow;
            // Never heard: the volume kept from the last time is 0.
            await page.evaluate(() => localStorage.setItem('volume', '0'));
            await filmInTheMini(page, request, film);
            const video = () =>
                page.evaluate(() => {
                    const own = document.querySelector<HTMLVideoElement>(
                        'video[data-e2e-mini="same"]'
                    );
                    return { paused: own?.paused, muted: own?.muted };
                });
            await expect.poll(video).toEqual({ paused: false, muted: true });
            const shown = await twoSecondsPlayed(page);
            expect(shown.frames).toBeGreaterThan(0);

            const float = await reduceAurora(app);
            await expect.poll(video).toEqual({ paused: false, muted: true });

            // Paused across Chromium's tenth second, then played.
            const toggle = floatPart(float, 'mini-float-toggle');
            await toggle.click();
            await expect.poll(async () => (await video()).paused).toBe(true);
            // eslint-disable-next-line playwright/no-wait-for-timeout -- nothing on the page tells when Chromium has looked: its 10 s, and 2 more
            await page.waitForTimeout(12_000);
            await toggle.click();
            await expect.poll(async () => (await video()).paused).toBe(false);
            const again = await twoSecondsPlayed(page);
            expect(again.rate).toBeGreaterThan(shown.rate / 2);
            await expectSameVideoPlaying(page);
        } finally {
            await closeElectronApp(app);
        }
    });
});
