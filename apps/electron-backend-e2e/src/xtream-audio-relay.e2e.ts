/**
 * A film whose sound Chromium cannot decode plays with its sound, at once.
 *
 * Hugo, 17 Nov 2026 at 20:33: « pour certain film/serie je n'ai psa de son
 * […] j'avais le son direct quand je clique ». The portal here serves a real
 * Matroska file with AC-3 sound, made by the ffmpeg Aurora bundles, behind
 * the playback headers its playlist requires. Chromium plays its picture and
 * drops its sound; the HTML5 player must hand it to the main process's relay,
 * which must reach the portal with the same headers, and the element must
 * decode sound from there — through a jump and from a resume point too.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    goToDashboard,
    launchElectronApp,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
    xtreamMockServer,
} from './electron-test-fixtures';
import {
    expectRendererReloadedOnRoute,
    reloadFromMainProcess,
} from './renderer-reload.support';
import { choosePlayer } from './xtream-live-format.fixture';

const playbackHeaders = {
    userAgent: 'SyntheticRelayAgent/1.0',
    referrer: 'https://relay.example/watch',
    origin: 'https://relay-origin.example',
};

/** 30 s of 320×240 H.264 with an AC-3 sound, as many panels serve films. */
function makeAc3Film(): Buffer {
    const ffmpeg = require('ffmpeg-static') as string;
    const dir = mkdtempSync(join(tmpdir(), 'aurora-ac3-'));
    const file = join(dir, 'film.mkv');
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
                'testsrc=size=320x240:rate=25',
                '-f',
                'lavfi',
                '-i',
                'sine=frequency=440:sample_rate=48000',
                '-t',
                '30',
                '-c:v',
                'libx264',
                '-preset',
                'ultrafast',
                '-pix_fmt',
                'yuv420p',
                '-g',
                '25',
                '-c:a',
                'ac3',
                '-b:a',
                '128k',
                file,
            ],
            { windowsHide: true, stdio: 'ignore' }
        );
        return readFileSync(file);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
}

interface MediaRequest {
    path: string;
    /** ffmpeg sends `Icy-MetaData: 1`; Chromium does not. */
    fromFfmpeg: boolean;
    userAgent?: string;
    referer?: string;
    origin?: string;
    /** The Range header as ffmpeg or Chromium sent it. */
    range?: string;
    /** True only for the request that {@link createAc3Portal}'s `refuseNextFfmpeg` turned away; a 403 for wrong headers leaves it unset. */
    refused?: boolean;
}

async function createAc3Portal(film: Buffer) {
    const mediaRequests: MediaRequest[] = [];
    let refuseFfmpeg = false;
    const server = createServer(async (request, response) => {
        const incoming = new URL(request.url ?? '/', xtreamMockServer);
        if (/^\/(movie|series)\//.test(incoming.pathname)) {
            const entry: MediaRequest = {
                path: incoming.pathname,
                fromFfmpeg: request.headers['icy-metadata'] === '1',
                userAgent: request.headers['user-agent'],
                referer: request.headers.referer,
                origin: request.headers.origin,
                range: request.headers.range,
            };
            mediaRequests.push(entry);
            if (
                entry.userAgent !== playbackHeaders.userAgent ||
                entry.referer !== playbackHeaders.referrer ||
                entry.origin !== playbackHeaders.origin
            ) {
                response.writeHead(403).end();
                return;
            }
            // Armed by `refuseNextFfmpeg()`: a panel that has not yet freed the
            // previous stream's connection turns the next ffmpeg away, once
            // (3R-ST-SAUT-LECTEUR-FERME). Only an opening (no Range, or from byte
            // 0): the previous relay's reconnection asks from a later byte, and passes.
            if (
                refuseFfmpeg &&
                entry.fromFfmpeg &&
                (entry.range ?? 'bytes=0-') === 'bytes=0-'
            ) {
                refuseFfmpeg = false;
                entry.refused = true;
                response.writeHead(403).end();
                return;
            }
            const range = /^bytes=(\d+)-(\d*)$/.exec(
                request.headers.range ?? ''
            );
            const start = range ? Number(range[1]) : 0;
            const end = range?.[2]
                ? Math.min(Number(range[2]), film.length - 1)
                : film.length - 1;
            response
                .writeHead(range ? 206 : 200, {
                    'content-type': 'video/x-matroska',
                    'cache-control': 'no-store',
                    'accept-ranges': 'bytes',
                    'content-length': end - start + 1,
                    ...(range
                        ? {
                              'content-range': `bytes ${start}-${end}/${film.length}`,
                          }
                        : {}),
                })
                .end(film.subarray(start, end + 1));
            return;
        }
        try {
            const upstream = new URL(xtreamMockServer);
            upstream.pathname = incoming.pathname;
            upstream.search = incoming.search;
            const result = await fetch(upstream, {
                signal: AbortSignal.timeout(10_000),
            });
            response
                .writeHead(result.status, {
                    'content-type': 'application/json',
                })
                .end(await result.text());
        } catch {
            response.writeHead(502).end();
        }
    });
    await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', resolve);
    });
    const address = server.address();
    if (!address || typeof address === 'string') {
        throw new Error('Missing port');
    }
    return {
        origin: `http://127.0.0.1:${address.port}`,
        mediaRequests,
        /**
         * ffmpeg's next request for a film or an episode that carries the
         * playlist's headers and opens it (no Range, or `bytes=0-`) gets a 403,
         * once (two calls before it still refuse one request).
         */
        refuseNextFfmpeg: (): void => {
            refuseFfmpeg = true;
        },
        close: () =>
            new Promise<void>((resolve, reject) => {
                server.close((error) => (error ? reject(error) : resolve()));
                server.closeAllConnections();
            }),
    };
}

interface VideoReading {
    src: string;
    start: number | null;
    currentTime: number;
    audioBytes: number;
    videoBytes: number;
    audioTracks: number | null;
}

function readVideo(element: HTMLVideoElement): VideoReading {
    const src = element.currentSrc;
    const start = /[?&]start=([\d.]+)/.exec(src)?.[1];
    const counters = element as HTMLVideoElement & {
        webkitAudioDecodedByteCount?: number;
        webkitVideoDecodedByteCount?: number;
        audioTracks?: { length: number };
    };
    return {
        src,
        start: start === undefined ? null : Number(start),
        currentTime: element.currentTime,
        audioBytes: counters.webkitAudioDecodedByteCount ?? -1,
        videoBytes: counters.webkitVideoDecodedByteCount ?? -1,
        audioTracks: counters.audioTracks?.length ?? null,
    };
}

const RELAY_SRC = /^http:\/\/127\.0\.0\.1:\d+\/audio-relay\/[\w-]+\?start=/;

let film: Buffer;

test.beforeAll(() => {
    film = makeAc3Film();
});

for (const action of ['movie Play', 'movie Resume'] as const) {
    test(`@electron @xtream an AC-3 film plays with its sound through the relay (${action})`, async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(150_000);
        await resetMockServers(request, ['xtream']);
        const portal = await createAc3Portal(film);
        let app: Awaited<ReturnType<typeof launchElectronApp>> | undefined;
        try {
            app = await launchElectronApp(dataDir, {
                args: ['--autoplay-policy=no-user-gesture-required'],
            });
            const page = app.mainWindow;
            await choosePlayer(page);
            await goToDashboard(page);
            await addXtreamPortal(page, {
                name: 'AC-3 portal',
                serverUrl: portal.origin,
                username: 'minimal',
                password: 'minimal',
            });
            await waitForXtreamWorkspaceReady(page);
            const playlistId = new URL(page.url()).pathname.match(
                /xtreams\/([^/]+)/
            )?.[1];
            if (!playlistId) throw new Error('Missing Xtream playlist route');
            const saved = await page.evaluate(
                ({ id, headers }) =>
                    window.electron.dbUpdatePlaylist(id, headers),
                { id: playlistId, headers: playbackHeaders }
            );
            expect(saved.success).toBe(true);
            await reloadFromMainProcess(app);
            await expectRendererReloadedOnRoute(page, /\/xtreams\//);
            await waitForXtreamWorkspaceReady(page);
            await page
                .getByRole('link', { name: 'Movies', exact: true })
                .click();
            await page.locator('app-grid-list mat-card').first().click();
            await page.waitForURL(/\/vod\/[^/]+\/[^/]+$/);
            if (action === 'movie Resume') {
                const id = Number(
                    new URL(page.url()).pathname.split('/').pop()
                );
                await page.evaluate(
                    ({ playlistId, id }) =>
                        window.electron.dbSavePlaybackPosition(playlistId, {
                            contentXtreamId: id,
                            contentType: 'vod',
                            positionSeconds: 5,
                            durationSeconds: 30,
                        }),
                    { playlistId, id }
                );
                await reloadFromMainProcess(app);
                await expectRendererReloadedOnRoute(
                    page,
                    /\/vod\/[^/]+\/[^/]+$/
                );
            }
            const play = page.locator('[data-testid="vod-primary-action"]');
            await expect(play).toBeEnabled();
            const clickedAt = Date.now();
            await play.click();

            const video = page
                .locator('app-portal-inline-player video')
                .first();
            // The relay took over, from the resume point when there is one.
            await expect
                .poll(() => video.evaluate(readVideo).then((r) => r.src), {
                    timeout: 20_000,
                })
                .toMatch(RELAY_SRC);
            const relayed = await video.evaluate(readVideo);
            if (action === 'movie Resume') {
                expect(relayed.start).toBeGreaterThanOrEqual(5);
                expect(relayed.start).toBeLessThan(6);
            } else {
                expect(relayed.start).toBeLessThan(1);
            }

            // The sound is decoded, and soon after the click.
            await expect
                .poll(
                    () => video.evaluate(readVideo).then((r) => r.audioBytes),
                    {
                        timeout: 20_000,
                    }
                )
                .toBeGreaterThan(0);
            const soundAfterMs = Date.now() - clickedAt;
            const playing = await video.evaluate(readVideo);
            expect(playing.audioTracks).toBe(1);
            expect(playing.videoBytes).toBeGreaterThan(0);
            test.info().annotations.push({
                type: 'sound-after-click-ms',
                description: String(soundAfterMs),
            });

            // ffmpeg reached the portal with the playlist's headers.
            expect(
                portal.mediaRequests.filter(
                    (entry) =>
                        entry.fromFfmpeg &&
                        entry.userAgent === playbackHeaders.userAgent &&
                        entry.referer === playbackHeaders.referrer &&
                        entry.origin === playbackHeaders.origin
                ).length
            ).toBeGreaterThan(0);

            if (action === 'movie Play') {
                // A jump restarts the relay at the film second it aims at.
                await expect
                    .poll(() =>
                        video.evaluate((v: HTMLVideoElement) => v.currentTime)
                    )
                    .toBeGreaterThan(0.5);
                await video.hover();
                await page.keyboard.press('ArrowRight');
                await expect
                    .poll(
                        () => video.evaluate(readVideo).then((r) => r.start),
                        {
                            timeout: 10_000,
                        }
                    )
                    .toBeGreaterThanOrEqual(5);
                const jumped = await video.evaluate(readVideo);
                expect(jumped.src).toMatch(RELAY_SRC);
                expect(jumped.start).toBeLessThan(9);
                await expect
                    .poll(
                        () =>
                            video.evaluate(
                                (v: HTMLVideoElement) => v.currentTime
                            ),
                        { timeout: 15_000 }
                    )
                    .toBeGreaterThan(0.3);
                await expect
                    .poll(() =>
                        video.evaluate(readVideo).then((r) => r.audioBytes)
                    )
                    .toBeGreaterThan(0);
            }
        } finally {
            try {
                if (app) await closeElectronApp(app);
            } finally {
                await portal.close();
            }
        }
    });
}

// 3R-ST-SAUT-LECTEUR-FERME (the 5th window, 5 Dec 2026 at 00:47): a panel
// still holding the connection of the stream before refused a jump's
// restart, and the film went back as it was — without its relay nor its
// subtitles. The player tries the jump again a second later.
test('@electron @xtream a jump whose relay the provider refuses once still plays through the relay', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(150_000);
    await resetMockServers(request, ['xtream']);
    const portal = await createAc3Portal(film);
    let app: Awaited<ReturnType<typeof launchElectronApp>> | undefined;
    try {
        app = await launchElectronApp(dataDir, {
            args: ['--autoplay-policy=no-user-gesture-required'],
        });
        const page = app.mainWindow;
        await choosePlayer(page);
        await goToDashboard(page);
        await addXtreamPortal(page, {
            name: 'AC-3 portal',
            serverUrl: portal.origin,
            username: 'minimal',
            password: 'minimal',
        });
        await waitForXtreamWorkspaceReady(page);
        const playlistId = new URL(page.url()).pathname.match(
            /xtreams\/([^/]+)/
        )?.[1];
        if (!playlistId) throw new Error('Missing Xtream playlist route');
        const saved = await page.evaluate(
            ({ id, headers }) => window.electron.dbUpdatePlaylist(id, headers),
            { id: playlistId, headers: playbackHeaders }
        );
        expect(saved.success).toBe(true);
        await reloadFromMainProcess(app);
        await expectRendererReloadedOnRoute(page, /\/xtreams\//);
        await waitForXtreamWorkspaceReady(page);
        await page.getByRole('link', { name: 'Movies', exact: true }).click();
        await page.locator('app-grid-list mat-card').first().click();
        await page.waitForURL(/\/vod\/[^/]+\/[^/]+$/);
        const play = page.locator('[data-testid="vod-primary-action"]');
        await expect(play).toBeEnabled();
        await play.click();

        const video = page.locator('app-portal-inline-player video').first();
        await expect
            .poll(() => video.evaluate(readVideo).then((r) => r.src), {
                timeout: 20_000,
            })
            .toMatch(RELAY_SRC);
        await expect
            .poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime))
            .toBeGreaterThan(0.5);

        const before = portal.mediaRequests.length;
        portal.refuseNextFfmpeg();
        await video.hover();
        await page.keyboard.press('ArrowRight');
        await expect
            .poll(() => video.evaluate(readVideo).then((r) => r.start), {
                timeout: 10_000,
            })
            .toBeGreaterThanOrEqual(5);
        const jumped = await video.evaluate(readVideo);
        expect(jumped.start).toBeLessThan(9);
        await expect
            .poll(
                async () => {
                    const r = await video.evaluate(readVideo);
                    return r.currentTime > 1 && RELAY_SRC.test(r.src);
                },
                { timeout: 20_000 }
            )
            .toBe(true);
        const settled = await video.evaluate(readVideo);
        expect(settled.src).toMatch(RELAY_SRC);
        expect(settled.start).toBeGreaterThanOrEqual(5);
        expect(settled.start).toBe(jumped.start);
        await expect
            .poll(() => video.evaluate(readVideo).then((r) => r.audioBytes), {
                timeout: 20_000,
            })
            .toBeGreaterThan(0);
        expect(
            portal.mediaRequests.filter((r) => r.refused === true)
        ).toHaveLength(1);
        const ffmpegSince = portal.mediaRequests
            .slice(before)
            .filter((r) => r.fromFfmpeg);
        const refusedAt = ffmpegSince.findIndex((r) => r.refused === true);
        expect(refusedAt).toBeGreaterThanOrEqual(0);
        // The jump's new try: an opening of ffmpeg, with the playlist's
        // headers, served after the refusal (a reconnection asks further).
        expect(
            ffmpegSince
                .slice(refusedAt + 1)
                .some(
                    (r) =>
                        r.refused !== true &&
                        (r.range ?? 'bytes=0-') === 'bytes=0-' &&
                        r.userAgent === playbackHeaders.userAgent &&
                        r.referer === playbackHeaders.referrer &&
                        r.origin === playbackHeaders.origin
                )
        ).toBe(true);
    } finally {
        try {
            if (app) await closeElectronApp(app);
        } finally {
            await portal.close();
        }
    }
});

// 3R-SAUT-BLOQUE-RELAIS-F4 (the 4th window, 10 Dec 2026, writing
// 3R-SAUT-BLOQUE-SANS-MESSAGE-F4): a jump while the provider refuses every
// connection, the sound going through the relay. Under Windows ffmpeg does
// not see a refused connection — 5.5 s each start, three starts, then the
// film given back mute, then « Playback was cut off » 10 s later: ≈ 30 s,
// and the wrong word. Now the relay's 502 comes in milliseconds, the player
// asks the server's root, and says the provider is not answering at once.
test('@electron @xtream a jump while the provider refuses every connection says it is not answering, in seconds, never the film mute', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(150_000);
    await resetMockServers(request, ['xtream']);
    const portal = await createAc3Portal(film);
    let app: Awaited<ReturnType<typeof launchElectronApp>> | undefined;
    try {
        app = await launchElectronApp(dataDir, {
            args: ['--autoplay-policy=no-user-gesture-required'],
        });
        const page = app.mainWindow;
        await choosePlayer(page);
        await goToDashboard(page);
        await addXtreamPortal(page, {
            name: 'AC-3 portal',
            serverUrl: portal.origin,
            username: 'minimal',
            password: 'minimal',
        });
        await waitForXtreamWorkspaceReady(page);
        const playlistId = new URL(page.url()).pathname.match(
            /xtreams\/([^/]+)/
        )?.[1];
        if (!playlistId) throw new Error('Missing Xtream playlist route');
        const saved = await page.evaluate(
            ({ id, headers }) => window.electron.dbUpdatePlaylist(id, headers),
            { id: playlistId, headers: playbackHeaders }
        );
        expect(saved.success).toBe(true);
        await reloadFromMainProcess(app);
        await expectRendererReloadedOnRoute(page, /\/xtreams\//);
        await waitForXtreamWorkspaceReady(page);
        await page.getByRole('link', { name: 'Movies', exact: true }).click();
        await page.locator('app-grid-list mat-card').first().click();
        await page.waitForURL(/\/vod\/[^/]+\/[^/]+$/);
        const play = page.locator('[data-testid="vod-primary-action"]');
        await expect(play).toBeEnabled();
        await play.click();

        const video = page.locator('app-portal-inline-player video').first();
        await expect
            .poll(() => video.evaluate(readVideo).then((r) => r.src), {
                timeout: 20_000,
            })
            .toMatch(RELAY_SRC);
        await expect
            .poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime))
            .toBeGreaterThan(0.5);
        const banner = page.getByTestId('playback-diagnostic-banner');

        // The provider goes: its port refuses every connection.
        await portal.close();
        await video.hover();
        await page.keyboard.press('ArrowRight');
        const jumped = Date.now();

        await expect(banner).toContainText('Your provider is not answering', {
            timeout: 20_000,
        });
        const took = Date.now() - jumped;
        test.info().annotations.push({
            type: 'provider-word-ms',
            description: String(took),
        });
        // Three starts refused in milliseconds (1 s + 2 s apart), the ask:
        // ≈ 3 s; before, ≈ 30 s.
        expect(took).toBeLessThan(10_000);
        // Never the film given back mute, nor the wrong word.
        const after = await video.evaluate(readVideo);
        expect(after.src).not.toContain('/movie/');
        await expect(banner).not.toContainText('Playback was cut off');
    } finally {
        try {
            if (app) await closeElectronApp(app);
        } finally {
            await portal.close().catch(() => undefined);
        }
    }
});
