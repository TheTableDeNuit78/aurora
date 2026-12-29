import { readFileSync, writeFileSync } from 'node:fs';
import { createServer, type ServerResponse } from 'node:http';
import { join } from 'node:path';
import {
    channelItemByTitle,
    closeElectronApp,
    expect,
    goToDashboard,
    importM3uPlaylistFromNativeDialog,
    launchElectronApp,
    test,
} from './electron-test-fixtures';
import { createLocalMediaServer } from './local-media-server';

const transportStream = readFileSync(
    join(__dirname, '../../xtream-mock-server/src/fixtures/live.mpegts')
);
const nextStream = readFileSync(
    join(__dirname, '../../web-e2e/src/fixtures/playback/episode.webm')
);

/** An MPEG-TS padding packet (PID 0x1fff): no picture, no sound. */
const paddingPacket = Buffer.alloc(188, 0xff);
paddingPacket.set([0x47, 0x1f, 0xff, 0x10]);

async function startStalledStreamServer() {
    const activeRequests = new Set<ServerResponse>();
    let stalled = false;
    let requestCount = 0;
    const server = createServer((request, response) => {
        if (request.url !== '/stalled.ts') {
            response.writeHead(404).end();
            return;
        }
        requestCount++;
        activeRequests.add(response);
        response.on('close', () => activeRequests.delete(response));
        response.writeHead(200, {
            'Access-Control-Allow-Origin': '*',
            'Content-Type': 'video/mp2t',
            'Cache-Control': 'no-store',
        });
        // Valid media, then the padding a live channel never stops sending:
        // mpegts.js passes a chunk on only when the next one arrives, so on a
        // busy machine (one small chunk, then all the rest) the picture never
        // came. After stall(): no further writes or end(). A fulfilled
        // Playwright route cannot reproduce a pending body read.
        response.write(transportStream);
        const padding = setInterval(() => {
            if (!stalled) response.write(paddingPacket);
        }, 50);
        response.on('close', () => clearInterval(padding));
    });
    await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', () => {
            server.off('error', reject);
            resolve();
        });
    });
    const address = server.address();
    if (!address || typeof address === 'string') {
        server.close();
        throw new Error('Stalled stream server has no TCP address');
    }
    return {
        origin: `http://127.0.0.1:${address.port}`,
        activeRequests,
        requestCount: () => requestCount,
        /** From now on the channel sends nothing, its response still open. */
        stall: () => {
            stalled = true;
        },
        close: async () => {
            // Also clean up an intentionally leaked request in the red run.
            server.closeAllConnections();
            await new Promise<void>((resolve, reject) => {
                server.close((error) => (error ? reject(error) : resolve()));
            });
        },
    };
}

test('@playback @electron switching away from a stalled MPEG-TS channel closes its request', async ({
    dataDir,
}) => {
    const fixture = await startStalledStreamServer();
    // The next channel from a real local server, not from `page.route`
    // alone: the clip has no sound track, so the PC's player hands it to the
    // sound relay, whose PC side asks the film's server whether it answers
    // when its stream stops — the PC never sees a host only the page's
    // routes answer (3R-E2E-HOTE-FICTIF-RELAIS-F4).
    const next = await createLocalMediaServer({
        body: nextStream,
        resourcePath: '/next.webm',
        contentType: 'video/webm',
    });
    const nextStreamUrl = next.url;
    try {
        const playlistPath = join(dataDir, 'stalled-stream.m3u');
        writeFileSync(
            playlistPath,
            [
                '#EXTM3U',
                '#EXTINF:-1,Stalled MPEG-TS',
                `${fixture.origin}/stalled.ts`,
                '#EXTINF:-1,Next channel',
                nextStreamUrl,
            ].join('\n')
        );

        // The fresh profile defaults to HTML5 (C316 b), exercising its real
        // MPEG-TS session and the shipped mpegts.js bundle.
        const app = await launchElectronApp(dataDir);
        try {
            const page = app.mainWindow;
            const rendererErrors: string[] = [];
            page.on('pageerror', (error) => rendererErrors.push(error.message));
            await goToDashboard(page);
            await importM3uPlaylistFromNativeDialog(app, playlistPath);
            await page.waitForURL(/\/workspace\/playlists\/.+/);
            await channelItemByTitle(page, 'Stalled MPEG-TS').first().click();

            const video = page.locator('app-web-player-view video');
            await expect(video).toHaveCount(1);
            // A failure says whether the player waits for data, for « play »,
            // or failed.
            await expect
                .poll(async () => {
                    const state = await video.evaluate(
                        (element: HTMLVideoElement) => ({
                            time: element.currentTime,
                            paused: element.paused,
                            ready: element.readyState,
                            network: element.networkState,
                            held: element.buffered.length
                                ? element.buffered.end(0)
                                : 0,
                            error: element.error?.message ?? null,
                        })
                    );
                    return state.time > 0.5
                        ? 'playing'
                        : JSON.stringify({
                              ...state,
                              asked: fixture.requestCount(),
                              open: fixture.activeRequests.size,
                              rendererErrors,
                          });
                })
                .toBe('playing');
            // C702: mpegts.js cuts it up in the app's worker, off the thread
            // that draws the page, a `file:` page here.
            expect(
                page
                    .workers()
                    .filter((worker) =>
                        worker.url().endsWith('/assets/ts.worker.js')
                    )
            ).toHaveLength(1);
            // The server stops sending, playback exhausts its buffer, and the
            // HTTP response is still open when we switch channels.
            fixture.stall();
            await expect
                .poll(() =>
                    video.evaluate(
                        (element: HTMLVideoElement) =>
                            !element.paused &&
                            !element.ended &&
                            element.readyState < 3
                    )
                )
                .toBe(true);
            expect(fixture.requestCount()).toBe(1);
            expect(fixture.activeRequests.size).toBe(1);

            await channelItemByTitle(page, 'Next channel').first().click();
            // Observe the provider side before closing the window or server:
            // unloading the renderer would also hide the original connection leak.
            await expect.poll(() => fixture.activeRequests.size).toBe(0);
            await expect
                .poll(() =>
                    video.evaluate(
                        (element: HTMLVideoElement, url) =>
                            element.currentSrc === url &&
                            element.currentTime > 0.5,
                        nextStreamUrl
                    )
                )
                .toBe(true);
            expect(fixture.requestCount()).toBe(1);
            expect(rendererErrors).toEqual([]);
        } finally {
            await closeElectronApp(app);
        }
    } finally {
        await fixture.close();
        await next.close();
    }
});
