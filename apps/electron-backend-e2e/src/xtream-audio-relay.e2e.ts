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
import { goBackFromDetail } from './dashboard-e2e-flows';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    goToDashboard,
    launchElectronApp,
    type LaunchedElectronApp,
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

/**
 * 2 min of 320×240 H.264 with an AC-3 sound, as many panels serve films. Its
 * sound alone is 80 KB a second: from 40 s on, a place is over 3 MB away, past
 * the head the relay keeps from the listing (1 MB read,
 * 5-REPRISE-RELAYEE-TROIS-DEMANDES-F3), so a jump there asks the provider.
 */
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
                '120',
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
                '640k',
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
            // (3R-ST-SAUT-LECTEUR-FERME), at whatever byte: a jump no longer
            // opens the film again from 0 (5-REPRISE-RELAYEE-TROIS-DEMANDES-F3),
            // and a relay on an account never reconnects by itself.
            if (refuseFfmpeg && entry.fromFfmpeg) {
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
         * playlist's headers gets a 403, once (two calls before it still refuse
         * one request).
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
    /** The name of its picture track: a stream started near a second says it. */
    said: string | null;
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
        videoTracks?: ArrayLike<{ label?: string }>;
    };
    return {
        src,
        start: start === undefined ? null : Number(start),
        said: counters.videoTracks?.[0]?.label ?? null,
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

test('@electron @xtream an AC-3 film plays with its sound through the relay: from Play and from Resume, through a jump, a jump refused once, and a provider gone', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(240_000);
    await resetMockServers(request, ['xtream']);
    const portal = await createAc3Portal(film);
    let app: LaunchedElectronApp | undefined;
    try {
        app = await launchElectronApp(dataDir, {
            args: ['--autoplay-policy=no-user-gesture-required'],
        });
        const launched = app;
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

        const SHEET = /\/vod\/[^/]+\/[^/]+$/;
        const cards = page.locator('app-grid-list mat-card');
        const video = page.locator('app-portal-inline-player video').first();
        const read = () => video.evaluate(readVideo);
        const filmTime = () => read().then((r) => r.currentTime);
        /** What ffmpeg asked the provider for, at any byte. */
        const askings = () =>
            portal.mediaRequests.filter((entry) => entry.fromFfmpeg).length;
        /**
         * Ten seconds back, past where the relay started: nothing converted
         * covers it, so ffmpeg asks for that place. The button, not the arrow
         * (5 s): the film goes on, and a slow machine must still land before
         * that start. One click: two would be a burst, restarted twice.
         */
        const jumpBeforeRelayStart = async (): Promise<void> => {
            await video.hover();
            await page.getByRole('button', { name: 'Back 10 seconds' }).click();
        };

        /** « Play » or « Resume »: the relay takes over, its sound decoded. */
        const playThroughRelay = async (): Promise<VideoReading> => {
            const asked = portal.mediaRequests.length;
            const play = page.locator('[data-testid="vod-primary-action"]');
            await expect(play).toBeEnabled();
            const clickedAt = Date.now();
            await play.click();

            await expect
                .poll(() => read().then((r) => r.src), { timeout: 20_000 })
                .toMatch(RELAY_SRC);
            const relayed = await read();

            // The sound is decoded, and soon after the click.
            await expect
                .poll(() => read().then((r) => r.audioBytes), {
                    timeout: 20_000,
                })
                .toBeGreaterThan(0);
            const soundAfterMs = Date.now() - clickedAt;
            const playing = await read();
            expect(playing.audioTracks).toBe(1);
            expect(playing.videoBytes).toBeGreaterThan(0);
            test.info().annotations.push({
                type: 'sound-after-click-ms',
                description: String(soundAfterMs),
            });

            // ffmpeg reached the portal with the playlist's headers.
            expect(
                portal.mediaRequests
                    .slice(asked)
                    .filter(
                        (entry) =>
                            entry.fromFfmpeg &&
                            entry.userAgent === playbackHeaders.userAgent &&
                            entry.referer === playbackHeaders.referrer &&
                            entry.origin === playbackHeaders.origin
                    ).length
            ).toBeGreaterThan(0);
            return relayed;
        };

        await test.step('movie Play, then a jump', async () => {
            await cards.first().click();
            await page.waitForURL(SHEET);
            const relayed = await playThroughRelay();
            expect(relayed.start).toBeLessThan(1);

            // A jump moves the relay to the film second it aims at.
            await expect.poll(filmTime).toBeGreaterThan(0.5);
            // The listing, then what follows the head it kept.
            await expect.poll(askings).toBeGreaterThanOrEqual(2);
            const asked = askings();
            await video.hover();
            await page.keyboard.press('ArrowRight');
            await expect
                .poll(() => read().then((r) => r.start), { timeout: 10_000 })
                .toBeGreaterThanOrEqual(5);
            const jumped = await read();
            expect(jumped.src).toMatch(RELAY_SRC);
            expect(jumped.start).toBeLessThan(9);
            await expect
                .poll(filmTime, { timeout: 15_000 })
                .toBeGreaterThan(0.3);
            await expect
                .poll(() => read().then((r) => r.audioBytes))
                .toBeGreaterThan(0);
            // 5-LECTEUR-GESTES-F5: that second was already converted, so the
            // provider was not asked for the film again.
            expect(askings()).toBe(asked);
        });

        // Another film: the one before keeps its own saved position.
        await test.step('movie Resume', async () => {
            const firstSheet = page.url();
            await goBackFromDetail(page);
            await expect(video).toHaveCount(0);
            await cards.nth(1).click();
            await page.waitForURL(
                (url) => SHEET.test(url.href) && url.href !== firstSheet
            );
            const id = Number(new URL(page.url()).pathname.split('/').pop());
            await page.evaluate(
                ({ playlistId, id }) =>
                    window.electron.dbSavePlaybackPosition(playlistId, {
                        contentXtreamId: id,
                        contentType: 'vod',
                        positionSeconds: 60,
                        durationSeconds: 120,
                    }),
                { playlistId, id }
            );
            await reloadFromMainProcess(launched);
            await expectRendererReloadedOnRoute(page, SHEET);
            // The relay took over from the resume point.
            const relayed = await playThroughRelay();
            expect(relayed.start).toBeGreaterThanOrEqual(60);
            expect(relayed.start).toBeLessThan(61);
            // 5-REPRISE-RELAYEE-IMAGE-CLE-F3: on the keyframe there (one per
            // second), which Chromium reads in the picture track's name.
            expect(relayed.src).toContain('&near=1');
            expect((await read()).said).toBe('aurora-start:000060.000');
        });

        // 3R-ST-SAUT-LECTEUR-FERME (the 5th window, 5 Dec 2026 at 00:47): a
        // panel still holding the connection of the stream before refused a
        // jump's restart, and the film went back as it was — without its
        // relay nor its subtitles. The player tries the jump again a second
        // later.
        await test.step('a jump whose relay the provider refuses once still plays through the relay', async () => {
            await expect.poll(filmTime).toBeGreaterThan(0.5);
            // From where « Resume » started the relay.
            const from = (await read()).start ?? Number.NaN;
            const before = portal.mediaRequests.length;
            portal.refuseNextFfmpeg();
            await jumpBeforeRelayStart();
            await expect
                .poll(() => read().then((r) => r.start), { timeout: 10_000 })
                .toBeLessThan(from);
            const jumped = await read();
            expect(jumped.start).toBeGreaterThan(from - 10);
            await expect
                .poll(
                    async () => {
                        const r = await read();
                        return r.currentTime > 1 && RELAY_SRC.test(r.src);
                    },
                    { timeout: 20_000 }
                )
                .toBe(true);
            const settled = await read();
            expect(settled.src).toMatch(RELAY_SRC);
            expect(settled.start).toBe(jumped.start);
            await expect
                .poll(() => read().then((r) => r.audioBytes), {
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
            // The jump's new try: another ffmpeg, with the playlist's headers,
            // served after the refusal.
            expect(
                ffmpegSince
                    .slice(refusedAt + 1)
                    .some(
                        (r) =>
                            r.refused !== true &&
                            r.userAgent === playbackHeaders.userAgent &&
                            r.referer === playbackHeaders.referrer &&
                            r.origin === playbackHeaders.origin
                    )
            ).toBe(true);
        });

        // 3R-SAUT-BLOQUE-RELAIS-F4 (the 4th window, 10 Dec 2026, writing
        // 3R-SAUT-BLOQUE-SANS-MESSAGE-F4): a jump while the provider refuses
        // every connection, the sound going through the relay. Under Windows
        // ffmpeg does not see a refused connection — 5.5 s each start, three
        // starts, then the film given back mute, then « Playback was cut
        // off » 10 s later: ≈ 30 s, and the wrong word. Now the relay's 502
        // comes in milliseconds, the player asks the server's root, and says
        // the provider is not answering at once.
        await test.step('a jump while the provider refuses every connection says it is not answering, in seconds, never the film mute', async () => {
            await expect.poll(filmTime).toBeGreaterThan(0.5);
            const banner = page.getByTestId('playback-diagnostic-banner');

            // The provider goes: its port refuses every connection.
            await portal.close();
            await jumpBeforeRelayStart();
            const jumped = Date.now();

            await expect(banner).toContainText(
                'Your provider is not answering',
                { timeout: 20_000 }
            );
            const took = Date.now() - jumped;
            test.info().annotations.push({
                type: 'provider-word-ms',
                description: String(took),
            });
            // Three starts refused in milliseconds (1 s + 2 s apart), the
            // ask: ≈ 3 s; before, ≈ 30 s.
            expect(took).toBeLessThan(10_000);
            // Never the film given back mute, nor the wrong word.
            const after = await read();
            expect(after.src).not.toContain('/movie/');
            await expect(banner).not.toContainText('Playback was cut off');
        });
    } finally {
        try {
            if (app) await closeElectronApp(app);
        } finally {
            await portal.close().catch(() => undefined);
        }
    }
});
