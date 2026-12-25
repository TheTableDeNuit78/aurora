import type { Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    type LaunchedElectronApp,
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
import { xtreamPlaylistIdFromUrl } from './xtream-import-wait';

// ---------------------------------------------------------------------------
// 3R-SAUT-SANS-RANGE-RETOUR-A-0-F4 (the 4th window, 10 Dec 2026, its probe:
// `notes/fenetre-4-travail/apres-nuit-10dec/reprise-saut-ignore/
// sonde-2135.txt`): a film whose server answers without `Range` — a plain 200,
// in chunks, with neither a length nor `Accept-Ranges` — is a stream to
// Chromium, which lets it jump nowhere: its one seekable range is [0, 0], the
// whole film long. The resume point cannot be reached, and every jump landed
// on 0 (+10 s at 0:24 went to 0:00). Now (C491 A, Hugo, 21:50: « 491A ») the
// player's jumps leave such a film where it is; in place of « start over »,
// which lied on a film already at its start, the bandeau says why it cannot
// resume, and a jump asked says it again; its time left still shows; the
// saved place stays where he left it. The same film served in pieces still
// resumes, offers to start over, and jumps. Its own server, so that the film is not already
// whole in memory when the resume jump is asked; with a sound track, so that
// the element plays it itself (without one, the PC's sound relay would).
// ---------------------------------------------------------------------------

const RESUME_SECONDS = 60;

/** 2 min of a test card with a sound, in VP8 and Opus: Chromium plays both. */
function makeFilm(): Buffer {
    const ffmpeg = require('ffmpeg-static') as string;
    const dir = mkdtempSync(join(tmpdir(), 'aurora-no-range-'));
    const file = join(dir, 'film.webm');
    try {
        execFileSync(
            ffmpeg,
            [
                '-hide_banner',
                '-loglevel',
                'error',
                '-f',
                'lavfi',
                '-i',
                'testsrc2=size=160x90:rate=10',
                '-f',
                'lavfi',
                '-i',
                'sine=frequency=440:sample_rate=48000',
                '-t',
                '120',
                '-c:v',
                'libvpx',
                '-deadline',
                'realtime',
                '-cpu-used',
                '8',
                '-b:v',
                '150k',
                '-g',
                '10',
                '-c:a',
                'libopus',
                '-b:a',
                '24k',
                file,
            ],
            { stdio: 'pipe', windowsHide: true }
        );
        return readFileSync(file);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
}

/**
 * The film in pieces (206 to each `Range`), or as a stream: 200, in chunks,
 * 64 KB at once then 16 KB every 100 ms, neither length nor `Accept-Ranges`.
 */
function serveFilm(
    film: Buffer,
    inPieces: boolean
): Promise<{ server: Server; url: string }> {
    return new Promise((resolve) => {
        const server = createServer((request, response) => {
            const range = /^bytes=(\d+)-(\d*)$/.exec(
                request.headers.range ?? ''
            );
            if (inPieces && range) {
                const start = Number(range[1]);
                const end = range[2] ? Number(range[2]) : film.length - 1;
                response.writeHead(206, {
                    'content-type': 'video/webm',
                    'accept-ranges': 'bytes',
                    'content-length': String(end - start + 1),
                    'content-range': `bytes ${start}-${end}/${film.length}`,
                });
                response.end(film.subarray(start, end + 1));
                return;
            }
            response.writeHead(200, {
                'content-type': 'video/webm',
                'cache-control': 'no-store',
            });
            let offset = Math.min(64 * 1024, film.length);
            response.write(film.subarray(0, offset));
            const timer = setInterval(() => {
                if (response.destroyed || offset >= film.length) {
                    clearInterval(timer);
                    if (!response.destroyed) response.end();
                    return;
                }
                const next = Math.min(offset + 16 * 1024, film.length);
                response.write(film.subarray(offset, next));
                offset = next;
            }, 100);
            request.on('close', () => clearInterval(timer));
        });
        server.listen(0, '127.0.0.1', () => {
            const { port } = server.address() as AddressInfo;
            resolve({ server, url: `http://127.0.0.1:${port}/film.webm` });
        });
    });
}

const video = (page: Page) => page.locator('app-web-player-view video').first();

type LowestTracked = HTMLVideoElement & { lowestAfterJump?: number };

const currentTime = (page: Page) =>
    video(page).evaluate((element: HTMLVideoElement) => element.currentTime);

const savedFilmSeconds = (page: Page, playlistId: string) =>
    page.evaluate(
        async (id) =>
            (await window.electron.dbGetAllPlaybackPositions(id)).find(
                (row) => row.contentType === 'vod'
            )?.positionSeconds ?? null,
        playlistId
    );

/** Black Harbor left at 1:00, its sheet open; `filmUrl`: its server by then. */
async function openBlackHarbor(
    page: Page,
    filmUrl: () => string
): Promise<string> {
    await routePlayableStreams(page);
    // The fake Xtream's films → our server (the last route set goes first).
    await page.route(
        (url) =>
            url.origin === new URL(xtreamMockServer).origin &&
            /^\/movie\//.test(url.pathname),
        (route) =>
            route.fulfill({ status: 302, headers: { location: filmUrl() } })
    );
    await page.setViewportSize({ width: 1600, height: 900 });
    await addXtreamPortal(page, {
        username: 'marketing',
        password: 'marketing',
    });
    await waitForXtreamWorkspaceReady(page);
    const playlistId = xtreamPlaylistIdFromUrl(page.url());
    if (!playlistId) throw new Error('Xtream playlist route is missing');
    await page.evaluate(
        async ({ id, resume }) => {
            const films = await window.electron.dbGetContent(id, 'movie');
            const film = films.find((row) => row.title === 'Black Harbor');
            if (!film) throw new Error('No Black Harbor');
            await window.electron.dbSavePlaybackPosition(id, {
                contentXtreamId: film.xtream_id,
                contentType: 'vod',
                positionSeconds: resume,
                durationSeconds: 120,
            });
        },
        { id: playlistId, resume: RESUME_SECONDS }
    );
    await page.getByTestId('bar-tab-movies').click();
    await page
        .locator('app-workspace-context-panel .category-item:visible')
        .first()
        .click();
    const card = page.locator('.category-content-layout mat-card').first();
    await expect(card).toBeVisible({ timeout: 20_000 });
    await card.click();
    return playlistId;
}

/** THROWAWAY (window 8, 26 Dec 2026): what the page does while a click waits. */
interface Regard {
    readonly depart: number;
    readonly images: number[];
    readonly tours: number[];
    readonly places: string[];
    readonly longues: string[];
}

const regarder = (page: Page) =>
    page.evaluate(() => {
        const regard = {
            depart: performance.now(),
            images: [] as number[],
            tours: [] as number[],
            places: [] as string[],
            longues: [] as string[],
        };
        Object.assign(globalThis, { __f8regard: regard });
        const image = (t: number) => {
            regard.images.push(t);
            const { x, y, width } =
                document
                    .querySelector('[data-testid="vod-primary-action"]')
                    ?.getBoundingClientRect() ?? new DOMRect();
            const place = `${x.toFixed(1)},${y.toFixed(1)},${width.toFixed(1)}`;
            if (regard.places.at(-1) !== place) regard.places.push(place);
            requestAnimationFrame(image);
        };
        requestAnimationFrame(image);
        setInterval(() => regard.tours.push(performance.now()), 50);
        new PerformanceObserver((vues) => {
            for (const { duration, startTime } of vues.getEntries())
                regard.longues.push(
                    `${duration.toFixed(0)} à ${(startTime - regard.depart).toFixed(0)}`
                );
        }).observe({ entryTypes: ['longtask'] });
    });

const ouRien = <T>(promesse: Promise<T>, quoi: string) =>
    Promise.race([
        promesse.catch((erreur: unknown) => `${quoi} : ${String(erreur)}`),
        new Promise<string>((ok) =>
            setTimeout(() => ok(`${quoi} : aucune réponse en 5 s`), 5_000)
        ),
    ]);

async function dire({ electronApp, mainWindow }: LaunchedElectronApp) {
    const page = await ouRien(
        mainWindow.evaluate(() => {
            const { __f8regard: r } = globalThis as unknown as {
                __f8regard: Regard;
            };
            const fin = performance.now();
            const trous = (l: number[]) =>
                [r.depart, ...l, fin]
                    .slice(1)
                    .map((t, n) => [
                        t - [r.depart, ...l][n],
                        [r.depart, ...l][n],
                    ])
                    .sort((a, b) => b[0] - a[0])
                    .slice(0, 4)
                    .map(
                        ([ms, a]) =>
                            `${ms.toFixed(0)} ms à ${(a - r.depart).toFixed(0)}`
                    );
            return {
                duree: fin - r.depart,
                images: r.images.length,
                'images, plus longs trous': trous(r.images),
                tours: r.tours.length,
                'fil, plus longs trous': trous(r.tours),
                longues: r.longues.slice(-12),
                places: [r.places.length, ...r.places.slice(-12)],
                'sous le clic': [
                    ...document.querySelectorAll(
                        '[data-testid="vod-primary-action"]'
                    ),
                ].map((bouton) => {
                    const { height, width, x, y } =
                        bouton.getBoundingClientRect();
                    const dessus = document.elementsFromPoint(
                        x + width / 2,
                        y + height / 2
                    );
                    return [
                        [x, y, width, height].map((n) => Math.round(n)).join(),
                        bouton.textContent?.trim().slice(0, 40),
                        ...dessus
                            .slice(0, 4)
                            .map(
                                (e) =>
                                    `${e.tagName}.${String(e.className).slice(0, 60)}`
                            ),
                    ];
                }),
                bouge: document
                    .getAnimations()
                    .map((a) => {
                        const { effect } = a;
                        const cible =
                            effect instanceof KeyframeEffect
                                ? `${effect.target?.tagName}.${effect.target?.className} ${effect.pseudoElement ?? ''}`
                                : '';
                        return `${a.constructor.name} ${a.playState} ${String(a.currentTime)} ${cible}`;
                    })
                    .slice(0, 15),
                etat: [
                    document.visibilityState,
                    document.hasFocus(),
                    document.fullscreenElement?.tagName ?? 'pas en plein écran',
                    innerWidth,
                    innerHeight,
                ],
                videos: [...document.querySelectorAll('video')].map(
                    (v) =>
                        `${v.paused} ${v.readyState} ${v.currentTime.toFixed(1)}`
                ),
            };
        }),
        'la page'
    );
    const programme = await ouRien(
        electronApp.evaluate(({ app, BrowserWindow }) => ({
            fenetres: BrowserWindow.getAllWindows().map((w) => ({
                bornes: w.getBounds(),
                devant: w.isFocused(),
                plein: w.isFullScreen(),
                reduite: w.isMinimized(),
                visible: w.isVisible(),
            })),
            processeur: app
                .getAppMetrics()
                .map(
                    ({ cpu, name, type }) =>
                        `${name ?? type} ${cpu.percentCPUUsage.toFixed(0)} %`
                ),
        })),
        'le programme'
    );
    const lignes = (de: string, quoi: unknown) =>
        typeof quoi === 'object' && quoi !== null
            ? Object.entries(quoi).map(
                  ([cle, dit]) => `${de}, ${cle} : ${JSON.stringify(dit)}`
              )
            : [`${de} : ${String(quoi)}`];
    return [...lignes('page', page), ...lignes('programme', programme)].join(
        '\n'
    );
}

/** « Continue » pressed on its sheet. */
async function resumeBlackHarbor(
    app: LaunchedElectronApp,
    lequel: string
): Promise<void> {
    const page = app.mainWindow;
    const primary = page.locator('[data-testid="vod-primary-action"]');
    await expect(primary).toContainText('Continue', { timeout: 20_000 });
    await startAndConfirmPlayback(
        page,
        async () => {
            await regarder(page);
            await app.electronApp.evaluate(({ app: programme }) =>
                programme.getAppMetrics()
            );
            const debut = Date.now();
            const lent = setTimeout(
                () =>
                    void dire(app).then((dit) =>
                        console.log(`RELEVÉ ${lequel}, à 8 s : ${dit}`)
                    ),
                8_000
            );
            try {
                await primary.click();
                console.log(`RELEVÉ ${lequel} : ${Date.now() - debut} ms`);
            } catch (erreur) {
                throw new Error(
                    // The shape the verdict keeps whole (aurora-voie-courte.mjs, direMessage).
                    [
                        `RELEVÉ ${lequel}, le clic tombe`,
                        '- Expected  - 1',
                        '+ Received  + 1',
                        await dire(app),
                        String(erreur).replace(/Call log:/i, 'journal'),
                    ].join('\n'),
                    { cause: erreur }
                );
            } finally {
                clearTimeout(lent);
                await page.screenshot({
                    path: test.info().outputPath('releve.png'),
                });
            }
        },
        1
    );
}

test.describe('Aurora: a film its server serves without Range', () => {
    let film: Buffer;

    test.beforeAll(() => {
        film = makeFilm();
    });

    test('it says why it starts from its start, a jump leaves it where it is, and its place is kept; served in pieces, it still resumes and jumps', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(300_000);
        const stream = await serveFilm(film, false);
        const pieces = await serveFilm(film, true);
        let url = stream.url;
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        try {
            const playlistId = await openBlackHarbor(page, () => url);
            await resumeBlackHarbor(app, 'le 1er clic');
            // Chromium cannot reach 1:00: the film starts at its beginning.
            expect(await currentTime(page)).toBeLessThan(RESUME_SECONDS - 5);
            await expect
                .poll(
                    () =>
                        video(page).evaluate((element: HTMLVideoElement) =>
                            element.seekable.length === 1
                                ? element.seekable.end(0)
                                : -1
                        ),
                    { timeout: 5_000 }
                )
                .toBe(0);
            // C491 A — in place of « Start from the beginning », which lied
            // (it starts from its start already): why it cannot resume.
            // Soft, these: before, the jump below failed in the same pass.
            const refused = page.getByTestId('player-resume-refused');
            await expect.soft(refused).toBeVisible({ timeout: 10_000 });
            await expect.soft(refused).toContainText('1:00');
            await expect.soft(refused).toContainText('skip ahead');
            expect
                .soft(await page.getByTestId('player-resume-restart').count())
                .toBe(0);
            // Its timeline stays one: the time left, never « --:-- ».
            await video(page).hover();
            await expect(
                page.getByTestId('player-controls-remaining-time')
            ).toBeVisible();
            await page.getByTestId('player-resume-close').click();
            await expect(page.getByTestId('player-resume-offer')).toHaveCount(
                0
            );

            await expect
                .poll(() => currentTime(page), { timeout: 15_000 })
                .toBeGreaterThan(4);
            await video(page).hover();
            const before = await currentTime(page);
            // The lowest time the film shows from now on, from its own events.
            await video(page).evaluate((element: HTMLVideoElement) => {
                const tracked = element as LowestTracked;
                tracked.lowestAfterJump = element.currentTime;
                const track = () => {
                    tracked.lowestAfterJump = Math.min(
                        tracked.lowestAfterJump ?? element.currentTime,
                        element.currentTime
                    );
                };
                element.addEventListener('seeking', track);
                element.addEventListener('timeupdate', track);
            });
            await page.keyboard.press('ArrowRight');
            // It says why again (« le redisent une fois »)…
            await expect.soft(refused).toBeVisible({ timeout: 5_000 });
            // …plays on a full second…
            await expect
                .poll(() => currentTime(page), { timeout: 10_000 })
                .toBeGreaterThan(before + 1);
            // …and never went back. Before: 0:00 at once (the probe: 24.2 → 0.00).
            expect(
                await video(page).evaluate(
                    (element: HTMLVideoElement) =>
                        (element as LowestTracked).lowestAfterJump
                )
            ).toBeGreaterThanOrEqual(before);

            // Watched from its start, not from 1:00: the 1:00 stays saved.
            await page.keyboard.press('Escape');
            await expect(page.locator('app-web-player-view')).toHaveCount(0, {
                timeout: 20_000,
            });
            await expect
                .poll(() => savedFilmSeconds(page, playlistId), {
                    timeout: 10_000,
                })
                .toBe(RESUME_SECONDS);

            // The same film, from a server that serves it in pieces.
            url = pieces.url;
            await resumeBlackHarbor(app, 'le 2e clic');
            expect(await currentTime(page)).toBeGreaterThanOrEqual(
                RESUME_SECONDS
            );
            // It resumed: « Start from the beginning » stands, as before.
            await expect(page.getByTestId('player-resume-restart')).toBeVisible(
                { timeout: 10_000 }
            );
            await expect(page.getByTestId('player-resume-refused')).toHaveCount(
                0
            );
            await video(page).hover();
            const resumed = await currentTime(page);
            await page.keyboard.press('ArrowRight');
            await expect
                .poll(() => currentTime(page), { timeout: 5_000 })
                .toBeGreaterThanOrEqual(resumed + 4);
        } finally {
            await closeElectronApp(app);
            stream.server.close();
            pieces.server.close();
        }
    });
});
