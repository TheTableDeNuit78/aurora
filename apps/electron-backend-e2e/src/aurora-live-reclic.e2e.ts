/**
 * 3R-LIVE-RECLIC-RECHARGE-GUIDE-F2 (B, chosen the night of 14 to 15 Dec
 * 2026): a click on the channel already playing in Direct starts nothing
 * again. Before, each click closed its stream and opened it again at the
 * provider (one more connection asked of the account), drew its guide's
 * skeleton again and noted one more passage in the history. Paused, the
 * click still starts it again, back to live; another channel still starts.
 */
import type { Page } from '@playwright/test';
import {
    addXtreamPortal,
    channelItemByTitle,
    clickCategoryByNameExact,
    closeElectronApp,
    expect,
    launchElectronApp,
    openWorkspaceSection,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import {
    closeDesktopMini,
    routePlayableStreams,
    startAndConfirmPlayback,
} from './playable-stream-fixture';
import {
    fetchXtreamEpgFixture,
    fetchXtreamLiveFixture,
} from './portal-mock-fixtures';

const credentials = { username: 'epg', password: 'epg' };
/** A channel's stream at the provider: `/live/<user>/<password>/<id>.<ext>`. */
const LIVE_STREAM = /^\/live\/epg\/epg\/(\d+)\.(?:ts|m3u8)$/;
const GUIDE = 'app-live-stream-layout .epg-content';
const PLAYER_VIDEO = 'app-live-stream-layout .video-player video';
/** The file of the worker hls.js cuts a channel up in. */
const HLS_WORKER = '/assets/hls.worker.js';
/** One piece of a live list: the clip `routePlayableStreams` answers. */
const PIECE_SECONDS = 6;

/**
 * A provider that gives the account one place, as Hugo's does (28 Dec 2026):
 * a channel's address opens a session, whose own list is read from then on,
 * and closes the one before, whose list it refuses (509).
 */
async function routeOnePlace(page: Page) {
    const seen = { asked: [] as string[], refused: 0 };
    const startedAt = Date.now();
    await page.route(
        ({ pathname }) =>
            pathname.startsWith('/live/epg/epg/') && pathname.endsWith('.m3u8'),
        (route) => {
            const { pathname } = new URL(route.request().url());
            const channel = LIVE_STREAM.exec(pathname)?.[1];
            if (channel) seen.asked.push(channel);
            else if (!pathname.includes(`/session-${seen.asked.length}/`)) {
                seen.refused++;
                return route.fulfill({ status: 509 });
            }
            const first = Math.floor(
                (Date.now() - startedAt) / 1000 / PIECE_SECONDS
            );
            const lines = channel
                ? [
                      '#EXT-X-STREAM-INF:BANDWIDTH=2000000',
                      `session-${seen.asked.length}/live.m3u8`,
                  ]
                : [
                      '#EXT-X-VERSION:3',
                      `#EXT-X-TARGETDURATION:${PIECE_SECONDS}`,
                      `#EXT-X-MEDIA-SEQUENCE:${first}`,
                      `#EXT-X-DISCONTINUITY-SEQUENCE:${first}`,
                      // The same clip each time: its timestamps start again.
                      ...[first, first + 1, first + 2].flatMap((piece) => [
                          '#EXT-X-DISCONTINUITY',
                          `#EXTINF:${PIECE_SECONDS}.0,`,
                          `piece-${piece}.ts`,
                      ]),
                  ];
            return route.fulfill({
                contentType: 'application/vnd.apple.mpegurl',
                headers: { 'Cache-Control': 'no-store' },
                body: `${['#EXTM3U', ...lines].join('\n')}\n`,
            });
        }
    );
    return seen;
}

test('@electron @xtream a click on the channel playing starts nothing again (3R-LIVE-RECLIC-RECHARGE-GUIDE-F2)', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(180_000);
    await resetMockServers(request, ['xtream']);
    const fixture = await fetchXtreamEpgFixture(request, credentials);
    const live = await fetchXtreamLiveFixture(request, credentials);
    const [first, second] = live.items;
    const app = await launchElectronApp(dataDir);
    const page = app.mainWindow;
    try {
        await app.electronApp.evaluate(({ BrowserWindow }) =>
            BrowserWindow.getAllWindows()[0].setSize(1600, 1000)
        );
        await routePlayableStreams(page);
        // Each opening of a channel's stream at the provider, by its id.
        const opened: string[] = [];
        page.on('request', (sent) => {
            const id = LIVE_STREAM.exec(new URL(sent.url()).pathname)?.[1];
            if (id) opened.push(id);
        });
        await addXtreamPortal(page, { name: 'Reclic Portal', ...credentials });
        await waitForXtreamWorkspaceReady(page);
        await openWorkspaceSection(page, 'Live TV');
        await clickCategoryByNameExact(page, fixture.categoryName);
        // The clip lasts 6 s and an ended live stream is tried again by a
        // click (its recovery): one second played, the reclick well within.
        await startAndConfirmPlayback(
            page,
            () =>
                channelItemByTitle(page, first.name ?? '')
                    .first()
                    .click(),
            1
        );
        expect(opened).toContain(String(first.stream_id));
        // 5-DIRECT-DECOUPE-HORS-DE-L-AFFICHAGE-F3: hls.js cuts the channel
        // up in its own worker, off the thread that draws the page. The
        // packaged app is a `file:` page, which only Electron itself shows.
        const cutters = () =>
            page
                .workers()
                .filter((worker) => worker.url().includes(HLS_WORKER));
        const [cutter, ...others] = cutters();
        expect(cutter?.url()).toContain(HLS_WORKER);
        expect(others).toHaveLength(0);
        // Its guide shown, then each skeleton (expanded) or « Loading »
        // (collapsed) it would draw again, counted.
        await expect(page.locator(GUIDE)).toContainText(
            fixture.shortEpg[0].title,
            { timeout: 20_000 }
        );
        await page.evaluate((guide) => {
            const seen = { loading: 0 };
            (window as unknown as { __reclic: typeof seen }).__reclic = seen;
            const content = document.querySelector(guide);
            new MutationObserver(() => {
                if (
                    content?.querySelector('[class*="--skeleton"]') ||
                    /\bLoading\b/.test(content?.textContent ?? '')
                )
                    seen.loading++;
            }).observe(content ?? document.body, {
                childList: true,
                subtree: true,
                characterData: true,
            });
        }, GUIDE);
        const before = opened.length;
        const guideDrawnAgain = () =>
            page.evaluate(
                () =>
                    (window as unknown as { __reclic: { loading: number } })
                        .__reclic.loading
            );
        // Still playing at the reclick: an ended clip would be tried again.
        expect(
            await page
                .locator(PLAYER_VIDEO)
                .first()
                .evaluate((video: HTMLVideoElement) => video.paused)
        ).toBe(false);

        // The same channel clicked again, in the list beside the player.
        await channelItemByTitle(page, first.name ?? '')
            .first()
            .click();
        // An absence: given its time, not polled for. Before, the stream
        // was asked again within a few milliseconds of the click.
        await page.waitForTimeout(1_500);
        expect(opened.slice(before)).toEqual([]);
        expect(await guideDrawnAgain()).toBe(0);
        await expect(page.locator(GUIDE)).toContainText(
            fixture.shortEpg[0].title
        );

        // Paused, the same click starts it again, back to live, as before
        // (the count sees the same channel's stream opened again).
        await page
            .locator(PLAYER_VIDEO)
            .first()
            .evaluate((video: HTMLVideoElement) => video.pause());
        await channelItemByTitle(page, first.name ?? '')
            .first()
            .click();
        await expect
            .poll(() => opened.slice(before), { timeout: 10_000 })
            .toContain(String(first.stream_id));

        // Another channel: started, its stream opened.
        const afterPause = opened.length;
        await startAndConfirmPlayback(
            page,
            () =>
                channelItemByTitle(page, second.name ?? '')
                    .first()
                    .click(),
            1
        );
        expect(opened.slice(afterPause)).toContain(String(second.stream_id));
        // Cut up by the first channel's own worker, not a cold one: each
        // channel has a player of its own, which ended it with itself.
        const after = cutters();
        expect(after).toHaveLength(1);
        expect(after[0] === cutter).toBe(true);

        await test.step('opened from its tile, a channel is the only one asked for (DEFAUT-CHAINE-VOISINE-COUPE-CELLE-QU-ON-OUVRE-F3)', async () => {
            // The list takes the place of the tiles as the channel starts: the
            // mouse, still where it clicked, is on another channel. Its list
            // was asked for that, and an account of one place then refused the
            // channel just opened, loaded again after 10 s.
            const places = () =>
                Promise.all(
                    live.items.map(async ({ name, stream_id }) => ({
                        id: String(stream_id),
                        box: (await channelItemByTitle(page, name ?? '')
                            .first()
                            .boundingBox()) ?? {
                            x: 0,
                            y: 0,
                            width: 0,
                            height: 0,
                        },
                    }))
                );
            const rows = await places();
            await openWorkspaceSection(page, 'Movies');
            await closeDesktopMini(page);
            await openWorkspaceSection(page, 'Live TV');
            await clickCategoryByNameExact(page, fixture.categoryName);
            await expect(
                page
                    .locator('app-live-stream-layout mat-card.grid-card--tile')
                    .first()
            ).toBeVisible({ timeout: 20_000 });
            const tiles = await places();
            // Where a tile and the row of another channel meet; the left half
            // of the row, clear of its buttons.
            const [spot] = tiles
                .flatMap((tile) =>
                    rows
                        .filter(({ id }) => id !== tile.id)
                        .map((row) => {
                            const left = Math.max(tile.box.x, row.box.x);
                            const right = Math.min(
                                tile.box.x + tile.box.width,
                                row.box.x + row.box.width / 2
                            );
                            const top = Math.max(tile.box.y, row.box.y);
                            const bottom = Math.min(
                                tile.box.y + tile.box.height,
                                row.box.y + row.box.height
                            );
                            return {
                                opens: tile.id,
                                brings: row.id,
                                x: (left + right) / 2,
                                y: (top + bottom) / 2,
                                room: Math.min(right - left, bottom - top),
                            };
                        })
                )
                .sort((a, b) => b.room - a.room);
            expect(spot.room, JSON.stringify({ tiles, rows })).toBeGreaterThan(
                8
            );

            const provider = await routeOnePlace(page);
            await startAndConfirmPlayback(
                page,
                () => page.mouse.click(spot.x, spot.y),
                1
            );
            await page.evaluate(() => {
                const seen = { emptied: 0 };
                (window as unknown as { __onePlace: typeof seen }).__onePlace =
                    seen;
                // Media events do not bubble: heard on their way down.
                document.addEventListener(
                    'emptied',
                    () => seen.emptied++,
                    true
                );
            });
            // Or this proves nothing: another channel is under the mouse.
            await expect
                .poll(() =>
                    page.evaluate(
                        ({ x, y }) =>
                            document
                                .elementFromPoint(x, y)
                                ?.closest('[data-live-channel]')
                                ?.getAttribute('data-live-channel'),
                        spot
                    )
                )
                .toBe(spot.brings);
            // Its list is read again every 6 s, and the third refusal in a row
            // loaded the channel again.
            // eslint-disable-next-line playwright/no-wait-for-timeout -- proves that nothing happens: an absence, given its time
            await page.waitForTimeout(15_000);
            const emptied = await page.evaluate(
                () =>
                    (window as unknown as { __onePlace: { emptied: number } })
                        .__onePlace.emptied
            );
            // Loaded again, a channel empties the video first.
            expect(emptied, JSON.stringify(provider)).toBe(0);
            expect(provider).toEqual({ asked: [spot.opens], refused: 0 });
        });
    } finally {
        await closeElectronApp(app);
    }
});
