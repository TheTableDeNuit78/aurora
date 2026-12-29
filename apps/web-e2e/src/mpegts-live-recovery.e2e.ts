import { m3uChannels } from './m3u-channels.helpers';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import { join } from 'node:path';
import type { CDPSession, Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { configureMockProviderBackend } from './provider-target-route';
import { selectWebPlayer } from './xtream-series-playback.fixture';
import { openAddPlaylist } from './workspace-bar.helpers';

/**
 * H26-5-1b — Hugo, 26 Nov 2026 at 23:48: « quand je regarde un direct j'ai
 * souvent : Impossible de charger le flux alors que ma co va tres bien ».
 * A live channel read by mpegts.js (a raw `.ts` stream) that the provider
 * cuts, or closes, while it plays comes back by itself: mpegts.js does not
 * reconnect a live stream (a cut becomes `UnrecoverableEarlyEof`, the failure
 * panel; a clean close froze the picture). One refused from the start still
 * shows the panel.
 *
 * Playwright's routes answer in one piece, so a real HTTP server sends the
 * stream here, at its own pace, and can cut it in the middle.
 */

/** Six seconds of H.264 + AAC (fixtures/README.md). */
const segment = readFileSync(
    join(__dirname, '../../xtream-mock-server/src/fixtures/live.mpegts')
);
const SEGMENT_SECONDS = 6;
const banner = '[data-test-id="playback-diagnostic-banner"]';
/** « La chaîne est coupée, je réessaie ». */
const reconnecting = '[data-test-id="player-reconnecting"]';

type Answer = 'stream' | 'cut' | 'silent' | 'mute' | 'refuse' | 'endless';

interface MediaCounters {
    __failurePanelSeen?: boolean;
    __playingAfterEmptied?: number;
    __timesSaidDown?: number;
}

test.use({
    launchOptions: { args: ['--autoplay-policy=no-user-gesture-required'] },
    serviceWorkers: 'block',
});

test.skip(
    ({ browserName }) => browserName !== 'chromium',
    'media assertions target Chromium'
);

/**
 * A live `.ts` channel sent at the pace it plays (the six seconds of the
 * fixture over six seconds). `answer(n)` says what the n-th request gets: the
 * stream, the stream cut after five of its six seconds, left open without a
 * byte more after them, or without one from the start, a 403, or the six
 * seconds again and again — as fast as they are read once `flood` is set.
 */
async function startTsServer(answer: (request: number) => Answer) {
    const state = { requests: 0, open: 0, flood: false };
    const sockets = new Set<Socket>();
    const cors = {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': '*',
    };
    const server = createServer((request, response) => {
        if (request.method === 'OPTIONS') {
            response.writeHead(204, cors);
            response.end();
            return;
        }
        const kind = answer(++state.requests);
        if (kind === 'refuse') {
            response.writeHead(403, cors);
            response.end('Forbidden');
            return;
        }
        response.writeHead(200, {
            ...cors,
            'Content-Type': 'video/mp2t',
            'Cache-Control': 'no-store',
        });
        if (kind === 'mute') {
            response.flushHeaders();
            return;
        }
        const tick = 100;
        const step = Math.ceil(
            segment.length / ((SEGMENT_SECONDS * 1000) / tick)
        );
        let offset = 0;
        state.open += 1;
        const flood = () => {
            if (response.destroyed) return;
            response.once('drain', flood);
            response.write(segment);
        };
        const timer = setInterval(() => {
            if (kind === 'cut' && offset >= (segment.length * 5) / 6) {
                clearInterval(timer);
                request.socket.destroy();
                return;
            }
            if (kind === 'silent' && offset >= (segment.length * 5) / 6) {
                clearInterval(timer);
                return;
            }
            if (kind === 'endless' && state.flood) {
                clearInterval(timer);
                response.write(segment.subarray(offset));
                flood();
                return;
            }
            if (kind === 'endless' && offset >= segment.length) offset = 0;
            if (offset >= segment.length) {
                clearInterval(timer);
                response.end();
                return;
            }
            response.write(segment.subarray(offset, offset + step));
            offset += step;
        }, tick);
        response.on('close', () => {
            state.open -= 1;
            clearInterval(timer);
        });
    });
    server.on('connection', (socket) => {
        sockets.add(socket);
        socket.on('close', () => sockets.delete(socket));
    });
    await new Promise<void>((resolve) =>
        server.listen(0, '127.0.0.1', resolve)
    );
    const { port } = server.address() as AddressInfo;
    return {
        state,
        url: `http://127.0.0.1:${port}/live/1.ts`,
        close: async () => {
            for (const socket of sockets) socket.destroy();
            await new Promise<void>((resolve) => server.close(() => resolve()));
        },
    };
}

async function startChannel(page: Page, url: string): Promise<Locator> {
    await configureMockProviderBackend(page);
    await selectWebPlayer(page, 'HTML5 video player');
    // Whether the failure panel ever appeared, even for a moment, and the
    // element playing again after a reload (media events do not bubble:
    // caught while capturing).
    // How often the channel is said down, too: a word that blinks counts twice.
    await page.addInitScript(
        ([panel, down]) => {
            const counters = window as unknown as MediaCounters;
            let emptiedSincePlaying = false;
            let saidDown = false;
            document.addEventListener(
                'emptied',
                () => {
                    emptiedSincePlaying = true;
                },
                true
            );
            document.addEventListener(
                'playing',
                () => {
                    if (!emptiedSincePlaying) return;
                    emptiedSincePlaying = false;
                    counters.__playingAfterEmptied =
                        (counters.__playingAfterEmptied ?? 0) + 1;
                },
                true
            );
            new MutationObserver(() => {
                if (document.querySelector(panel))
                    counters.__failurePanelSeen = true;
                const says = !!document.querySelector(down);
                if (says && !saidDown)
                    counters.__timesSaidDown =
                        (counters.__timesSaidDown ?? 0) + 1;
                saidDown = says;
            }).observe(document, { childList: true, subtree: true });
        },
        [banner, reconnecting]
    );
    await page.goto('/');
    await openAddPlaylist(page);
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('radio', { name: /Raw m3u text/ }).click();
    await dialog
        .locator('textarea')
        .fill(`#EXTM3U\n#EXTINF:-1,Live TS recovery\n${url}`);
    await dialog
        .getByRole('button', { name: 'Add playlist', exact: true })
        .click();
    await m3uChannels(page).first().click();
    return page.locator('app-html-video-player video');
}

const counters = (page: Page) =>
    page.evaluate(() => {
        const c = window as unknown as MediaCounters;
        return {
            failurePanelSeen: c.__failurePanelSeen ?? false,
            playingAfterEmptied: c.__playingAfterEmptied ?? 0,
            timesSaidDown: c.__timesSaidDown ?? 0,
        };
    });

const currentTime = (video: Locator) =>
    video.evaluate((v: HTMLVideoElement) => v.currentTime);

/** The channel plays, then loses its stream: it must come back and play on. */
async function expectComesBack(
    page: Page,
    video: Locator,
    server: Awaited<ReturnType<typeof startTsServer>>,
    screenshot: string,
    whileDown: () => Promise<void> = async () => undefined
) {
    await expect
        .poll(() => currentTime(video), { timeout: 30_000 })
        .toBeGreaterThan(1);
    await page.evaluate(() => {
        (window as unknown as MediaCounters).__playingAfterEmptied = 0;
    });
    expect(server.state.requests).toBe(1);

    // The stream is lost five or six seconds in: the channel asks again…
    await expect
        .poll(() => server.state.requests, { timeout: 30_000 })
        .toBeGreaterThan(1);
    await whileDown();
    // …plays again on a new engine…
    await expect
        .poll(async () => (await counters(page)).playingAfterEmptied, {
            timeout: 30_000,
        })
        .toBeGreaterThan(0);
    // …and keeps playing.
    const resumedAt = await currentTime(video);
    await expect
        .poll(() => currentTime(video), { timeout: 15_000 })
        .toBeGreaterThan(resumedAt + 1.5);

    expect((await counters(page)).failurePanelSeen).toBe(false);
    await expect(page.locator(banner)).toHaveCount(0);
    await page.screenshot({
        animations: 'disabled',
        path: test.info().outputPath(screenshot),
    });
}

/** How far two pictures of the player are, 0 to 255, away from its edges. */
const farApart = async (page: Page, one: Buffer, other: Buffer) =>
    page.evaluate(
        async (sources) => {
            const [a, b] = await Promise.all(
                sources.map(async (source) => {
                    const picture = new Image();
                    picture.src = `data:image/png;base64,${source}`;
                    await picture.decode();
                    const canvas = document.createElement('canvas');
                    canvas.width = canvas.height = 32;
                    const context = canvas.getContext('2d');
                    if (!context) throw new Error('no canvas');
                    const { width, height } = picture;
                    context.drawImage(
                        picture,
                        width / 4,
                        height / 4,
                        width / 2,
                        height / 2,
                        0,
                        0,
                        32,
                        32
                    );
                    return context.getImageData(0, 0, 32, 32).data;
                })
            );
            let apart = 0;
            a.forEach((value, i) => (apart += Math.abs(value - b[i])));
            return apart / a.length;
        },
        [one, other].map((picture) => picture.toString('base64'))
    );

/** The one line of the subtitle file loaded by hand. */
const LATE_LINE = 'Late line of the file';

/**
 * A subtitle file whose one line is on from 2.5 s on: at the end of each
 * six-second stream it is on screen; during the first seconds of the next
 * one (the restarted engine counts from 0 again) it must not be.
 */
const lateLineFile = () =>
    ['WEBVTT', '', '00:00:02.500 --> 00:05:00.000', LATE_LINE, ''].join('\n');

/** A node of `DOM.getDocument`, as far as {@link drawnLines} reads it. */
interface DomNode {
    nodeId: number;
    nodeType: number;
    nodeValue?: string;
    children?: DomNode[];
    shadowRoots?: DomNode[];
    shadowRootType?: string;
    contentDocument?: DomNode;
}

/**
 * How many subtitle lines reading `text` the element draws: they live in the
 * <video>'s own (user-agent) shadow tree, out of reach of the page's
 * scripts, so they are read through the DevTools protocol (the way of
 * xtream-film-subtitles.e2e.ts).
 */
async function drawnLines(cdp: CDPSession, text: string): Promise<number> {
    const { root } = (await cdp.send('DOM.getDocument', {
        depth: -1,
        pierce: true,
    })) as unknown as { root: DomNode };
    let count = 0;
    const walk = (node: DomNode, drawn: boolean): void => {
        if (
            drawn &&
            node.nodeType === 3 &&
            (node.nodeValue ?? '').trim() === text
        ) {
            count += 1;
            return;
        }
        for (const shadow of node.shadowRoots ?? []) {
            walk(shadow, drawn || shadow.shadowRootType === 'user-agent');
        }
        for (const child of node.children ?? []) walk(child, drawn);
        if (node.contentDocument) walk(node.contentDocument, false);
    };
    walk(root, false);
    return count;
}

/** The loaded file's track: its mode, whether its line is on, the time. */
const lateLine = (video: Locator) =>
    video.evaluate((element: HTMLVideoElement) => {
        const track = Array.from(element.textTracks).find(
            (candidate) => candidate.label === 'late.vtt'
        );
        return {
            mode: track?.mode ?? null,
            on: (track?.activeCues?.length ?? 0) > 0,
            time: element.currentTime,
        };
    });

const emptiedSinceMark = (page: Page) =>
    page.evaluate(
        () =>
            (window as unknown as { __emptiedSinceMark?: number })
                .__emptiedSinceMark ?? 0
    );

test('@web a live .ts channel: cut, closed or silent while it plays it comes back, a long pause gives its connection back until « Play », refused before it ever played it shows the failure panel, and a subtitle file leaves no line on screen over a restart', async ({
    page,
}) => {
    test.setTimeout(300_000);
    // One server: each part says what it answers, its requests counted from 1.
    let answer = (request: number): Answer =>
        request === 1 ? 'cut' : 'stream';
    const server = await startTsServer((request) => answer(request));
    try {
        await test.step('cut by the provider, it comes back without the failure panel', async () => {
            const video = await startChannel(page, server.url);
            await expectComesBack(page, video, server, 'mpegts-live-cut.png');
        });

        const listUrl = page.url();
        const replay = async (next: typeof answer): Promise<Locator> => {
            // The page goes first: its player asks for the channel again and again.
            await page.goto('about:blank');
            answer = next;
            server.state.requests = 0;
            await page.goto(listUrl);
            await m3uChannels(page).first().click();
            return page.locator('app-html-video-player video');
        };

        await test.step('closed by the provider, it comes back instead of freezing', async () => {
            const video = await replay(() => 'stream');
            await expectComesBack(
                page,
                video,
                server,
                'mpegts-live-closed.png'
            );
        });

        // DEFAUT-CHAINE-QUI-JOUAIT-FIGEE-SANS-RELANCE. jest holds its rules;
        // here, that Chromium says the picture has nothing more to show, and
        // that a new engine without a picture is not taken for one.
        await test.step('left open without a byte more, then silent once more, it says so until it comes back', async () => {
            const video = await replay(
                (request) =>
                    (['silent', 'mute'] as const)[request - 1] ?? 'stream'
            );
            const down = page.locator(reconnecting);
            await expectComesBack(
                page,
                video,
                server,
                'mpegts-live-silent.png',
                async () => {
                    await expect(down).toBeVisible({ timeout: 10_000 });
                    await page.screenshot({
                        animations: 'disabled',
                        path: test.info().outputPath('mpegts-live-down.png'),
                    });
                }
            );
            expect(server.state.requests).toBeGreaterThan(2);
            await expect(down).toHaveCount(0);
            expect((await counters(page)).timesSaidDown).toBe(1);
        });

        /**
         * 5-DIRECT-PAUSE-LONGUE-IMAGE-FIGEE-F4: in pause mpegts.js goes on
         * loading until Chromium keeps no more (12 MiB of sound, 150 MiB of
         * picture), then closes its connection. « Play » used up the rest and
         * froze, without a word: the next request never came.
         */
        await test.step('left in pause until the browser keeps no more, it gives its connection back, and « Play » tunes it again', async () => {
            const video = await replay(() => 'endless');
            await expect
                .poll(() => currentTime(video), { timeout: 30_000 })
                .toBeGreaterThan(1);
            expect(server.state).toMatchObject({ requests: 1, open: 1 });
            await video.evaluate((v: HTMLVideoElement) => v.pause());

            server.state.flood = true;
            await expect
                .poll(() => server.state.open, { timeout: 120_000 })
                .toBe(0);
            server.state.flood = false;
            expect(server.state.requests).toBe(1);
            expect((await counters(page)).failurePanelSeen).toBe(false);

            await page.evaluate(() => {
                (window as unknown as MediaCounters).__playingAfterEmptied = 0;
            });
            await video.evaluate((v: HTMLVideoElement) => v.play());
            await expect
                .poll(() => server.state.requests, { timeout: 30_000 })
                .toBe(2);
            await expect
                .poll(async () => (await counters(page)).playingAfterEmptied, {
                    timeout: 30_000,
                })
                .toBe(1);
            const resumedAt = await currentTime(video);
            await expect
                .poll(() => currentTime(video), { timeout: 15_000 })
                .toBeGreaterThan(resumedAt + 1.5);
            expect(server.state).toMatchObject({ requests: 2, open: 1 });
            expect((await counters(page)).failurePanelSeen).toBe(false);
            await page.screenshot({
                animations: 'disabled',
                path: test.info().outputPath('mpegts-live-full-buffer.png'),
            });
        });

        await test.step('refused before it ever played, it still shows the failure panel', async () => {
            await replay(() => 'refuse');
            await expect(page.locator(banner)).toBeVisible({ timeout: 30_000 });
            expect(server.state.requests).toBe(1);
        });

        /**
         * 3R-SOUS-TITRES-COLLES-REPRISE-HLS-F5 (the 5, 12 Dec 2026 at 22:22: « une
         * ligne de sous-titres peut rester collée quand hls.js ou mpegts.js recharge
         * l'élément après une coupure »). Each restart empties the element: Chromium
         * turns the file's lines off without taking their drawing away
         * (CueTimeline::OnReadyStateReset), so the line on screen at the cut stayed
         * drawn over the restarted stream until its second came back.
         */
        await test.step('a subtitle file loaded on it leaves no line on screen when the provider closes the stream', async () => {
            const video = await replay(() => 'stream');
            await expect
                .poll(() => currentTime(video), { timeout: 30_000 })
                .toBeGreaterThan(0.5);
            const cdp = await page.context().newCDPSession(page);

            // ⚙ « Load subtitle file… », the real file picker answered (the web
            // config has no `testIdAttribute`: the attribute, spelt out).
            const player = page.locator('app-html-video-player');
            await player.hover();
            await player
                .locator('[data-test-id="player-controls-settings-button"]')
                .click();
            await expect(
                page.locator('[data-test-id="player-settings-subtitles"]')
            ).toBeVisible({ timeout: 10_000 });
            const chooser = page.waitForEvent('filechooser');
            await page
                .locator('[data-test-id="player-controls-load-subtitle"]')
                .click();
            await (
                await chooser
            ).setFiles({
                name: 'late.vtt',
                mimeType: 'text/vtt',
                buffer: Buffer.from(lateLineFile()),
            });
            await expect
                .poll(async () => (await lateLine(video)).mode, {
                    timeout: 10_000,
                })
                .toBe('showing');
            await page
                .locator('[data-test-id="player-settings-close"]')
                .dispatchEvent('click');
            await expect(
                page.locator('[data-test-id="player-controls-settings-panel"]')
            ).toHaveCount(0);

            // The line on and drawn, late in a stream; then the next restart.
            await page.evaluate(() => {
                const marks = window as unknown as {
                    __emptiedSinceMark?: number;
                };
                marks.__emptiedSinceMark = 0;
                document.addEventListener(
                    'emptied',
                    () => {
                        marks.__emptiedSinceMark =
                            (marks.__emptiedSinceMark ?? 0) + 1;
                    },
                    true
                );
            });
            await expect
                .poll(
                    async () =>
                        (await lateLine(video)).on &&
                        (await drawnLines(cdp, LATE_LINE)) === 1,
                    { timeout: 30_000 }
                )
                .toBe(true);
            await page.evaluate(() => {
                (
                    window as unknown as { __emptiedSinceMark?: number }
                ).__emptiedSinceMark = 0;
            });
            await expect
                .poll(() => emptiedSinceMark(page), {
                    intervals: [100],
                    timeout: 30_000,
                })
                .toBeGreaterThan(0);

            // From the restart until just before the line's second: a line
            // drawn while neither reading around it had it on is a stuck one.
            const stuck: string[] = [];
            let early = 0;
            let reached = false;
            const until = Date.now() + 15_000;
            while (Date.now() < until) {
                const before = await lateLine(video);
                const drawn = await drawnLines(cdp, LATE_LINE);
                const after = await lateLine(video);
                if (after.time >= 2.3) {
                    reached = true;
                    break;
                }
                early += 1;
                if (drawn > 0 && !before.on && !after.on) {
                    stuck.push(`${after.time.toFixed(2)} s`);
                }
            }
            expect({ stuck, early: early >= 2, reached }).toEqual({
                stuck: [],
                early: true,
                reached: true,
            });

            // The file stays chosen: its line comes back at its second.
            await expect
                .poll(
                    async () => {
                        const line = await lateLine(video);
                        return (
                            line.mode === 'showing' &&
                            line.on &&
                            (await drawnLines(cdp, LATE_LINE)) === 1
                        );
                    },
                    { timeout: 15_000 }
                )
                .toBe(true);
            expect((await counters(page)).failurePanelSeen).toBe(false);
        });

        // 5-DIRECT-PAUSE-ARRETE-DE-CHARGER-F6 (Hugo, C690). jest holds its
        // rules; here, the connection, and the picture mpegts.js leaves on
        // screen once it dropped what it held. Last: its clock stays.
        await test.step('left in pause for three minutes, it closes its connection, its picture still there, and « Play » tunes it again', async () => {
            await page.clock.install();
            const video = await replay(() => 'endless');
            await expect
                .poll(() => currentTime(video), { timeout: 30_000 })
                .toBeGreaterThan(1);
            await video.evaluate((v: HTMLVideoElement) => v.pause());
            // The controls and the pause's own screen settled.
            await page.clock.fastForward(20_000);
            const before = await video.screenshot({
                path: test.info().outputPath('mpegts-live-paused.png'),
            });
            expect(server.state).toMatchObject({ requests: 1, open: 1 });

            await page.clock.fastForward(160_000);
            await expect
                .poll(() => server.state.open, { timeout: 15_000 })
                .toBe(0);
            const after = await video.screenshot({
                path: test.info().outputPath('mpegts-live-at-rest.png'),
            });
            expect(await farApart(page, before, after)).toBeLessThan(4);
            expect(server.state.requests).toBe(1);

            await video.evaluate((v: HTMLVideoElement) => v.play());
            await expect
                .poll(() => server.state, { timeout: 30_000 })
                .toMatchObject({ requests: 2, open: 1 });
            await expect
                .poll(() => currentTime(video), { timeout: 30_000 })
                .toBeGreaterThan(1.5);
            expect((await counters(page)).failurePanelSeen).toBe(false);
        });
    } finally {
        await server.close();
    }
});
