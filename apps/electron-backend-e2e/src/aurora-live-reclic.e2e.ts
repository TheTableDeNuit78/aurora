/**
 * 3R-LIVE-RECLIC-RECHARGE-GUIDE-F2 (B, chosen the night of 14 to 15 Dec
 * 2026): a click on the channel already playing in Direct starts nothing
 * again. Before, each click closed its stream and opened it again at the
 * provider (one more connection asked of the account), drew its guide's
 * skeleton again and noted one more passage in the history. Paused, the
 * click still starts it again, back to live; another channel still starts.
 */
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

test('@electron @xtream a click on the channel playing starts nothing again (3R-LIVE-RECLIC-RECHARGE-GUIDE-F2)', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(120_000);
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
    } finally {
        await closeElectronApp(app);
    }
});
