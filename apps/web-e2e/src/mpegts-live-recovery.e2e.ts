import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import { join } from 'node:path';
import type { Locator, Page } from '@playwright/test';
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

type Answer = 'stream' | 'cut' | 'refuse';

interface MediaCounters {
    __failurePanelSeen?: boolean;
    __playingAfterEmptied?: number;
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
 * stream, the stream cut after five of its six seconds, or a 403.
 */
async function startTsServer(answer: (request: number) => Answer) {
    const state = { requests: 0 };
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
        const tick = 100;
        const step = Math.ceil(
            segment.length / ((SEGMENT_SECONDS * 1000) / tick)
        );
        let offset = 0;
        const timer = setInterval(() => {
            if (kind === 'cut' && offset >= (segment.length * 5) / 6) {
                clearInterval(timer);
                request.socket.destroy();
                return;
            }
            if (offset >= segment.length) {
                clearInterval(timer);
                response.end();
                return;
            }
            response.write(segment.subarray(offset, offset + step));
            offset += step;
        }, tick);
        response.on('close', () => clearInterval(timer));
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
    await page.addInitScript((selector) => {
        const counters = window as unknown as MediaCounters;
        let emptiedSincePlaying = false;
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
            if (document.querySelector(selector))
                counters.__failurePanelSeen = true;
        }).observe(document, { childList: true, subtree: true });
    }, banner);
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
    await page.locator('[data-test-id="channel-item"]').first().click();
    return page.locator('app-html-video-player video');
}

const counters = (page: Page) =>
    page.evaluate(() => {
        const c = window as unknown as MediaCounters;
        return {
            failurePanelSeen: c.__failurePanelSeen ?? false,
            playingAfterEmptied: c.__playingAfterEmptied ?? 0,
        };
    });

const currentTime = (video: Locator) =>
    video.evaluate((v: HTMLVideoElement) => v.currentTime);

/** The channel plays, then loses its stream: it must come back and play on. */
async function expectComesBack(
    page: Page,
    video: Locator,
    server: Awaited<ReturnType<typeof startTsServer>>,
    screenshot: string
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

test('@web a playing live .ts channel the provider cuts comes back without the failure panel', async ({
    page,
}) => {
    test.setTimeout(120_000);
    const server = await startTsServer((n) => (n === 1 ? 'cut' : 'stream'));
    try {
        const video = await startChannel(page, server.url);
        await expectComesBack(page, video, server, 'mpegts-live-cut.png');
    } finally {
        await server.close();
    }
});

test('@web a playing live .ts channel the provider closes comes back instead of freezing', async ({
    page,
}) => {
    test.setTimeout(120_000);
    const server = await startTsServer(() => 'stream');
    try {
        const video = await startChannel(page, server.url);
        await expectComesBack(page, video, server, 'mpegts-live-closed.png');
    } finally {
        await server.close();
    }
});

test('@web a live .ts channel refused before it ever played still shows the failure panel', async ({
    page,
}) => {
    test.setTimeout(90_000);
    const server = await startTsServer(() => 'refuse');
    try {
        await startChannel(page, server.url);
        await expect(page.locator(banner)).toBeVisible({ timeout: 30_000 });
        expect(server.state.requests).toBe(1);
    } finally {
        await server.close();
    }
});
