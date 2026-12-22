import type { Page } from '@playwright/test';
import { request as httpRequest } from 'node:http';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import { routePlayableStreams } from './playable-stream-fixture';
import { xtreamPlaylistIdFromUrl } from './xtream-import-wait';
import { choosePlayer } from './xtream-live-format.fixture';

// ---------------------------------------------------------------------------
// 3R-TEL-REPRISE-1MIN-F4 (Hugo, 10 Dec 2026 at 17:13: « j'étais à 26 minutes.
// Et quand je suis retourné sur Google pour terminer l'épisode, il m'a mis à 1
// minute » ; 17:40: « j'ai cliqué pour continuer l'épisode et la barre est
// revenue à 1 minute »). The sound relay's ffmpeg writes as fast as the
// element reads: paused long in the background, the provider drops its idle
// connection, ffmpeg stops, and the relay's stream ENDS there. The element
// reached the end of that stream and said « ended »: the app took it for the
// end of the episode — the next one played (the probe of 20:42), or, with
// none after it, the place was written as the episode's length and Play read
// the stream again from where the relay started.
// Here the relay's first stream from 10 s or later is served cut after 24
// fragments (6 s of the 30 s clip: a fragment every 0.25 s of film,
// AUDIO_RELAY_FRAGMENT_MICROSECONDS): the episode must go on from the second
// the element reached in it, by the same relay, and never move to the next
// one nor be written as finished. Where that stream starts depends on how far
// the clip played between two presses of → (10 s on a loaded machine, 12 s or
// more on a calm one): the restart is measured from it, never from a fixed
// second (3R-E2E-RELAY-CUT-INSTABLE-F4: « ≥ 18 » failed at 15.98 under the
// load of a group's run, the cut stream started at 10.00).
// ---------------------------------------------------------------------------

const FRAGMENTS = 24;

const video = (page: Page) => page.locator('app-web-player-view video').first();

/** The title's second, relayed or not (the relay's stream starts at `?start=`). */
const place = (page: Page) =>
    video(page).evaluate((element: HTMLVideoElement) => {
        const start = /[?&]start=([\d.]+)/.exec(element.currentSrc)?.[1];
        return (start ? Number(start) : 0) + element.currentTime;
    });

/** Where each whole top-level `moof` box of an fMP4 starts. */
function moofOffsets(body: Buffer): number[] {
    const offsets: number[] = [];
    let offset = 0;
    while (offset + 8 <= body.length) {
        let size = body.readUInt32BE(offset);
        if (size === 1) {
            if (offset + 16 > body.length) break;
            size = Number(body.readBigUInt64BE(offset + 8));
        }
        if (size < 8 || offset + size > body.length) break;
        if (body.toString('latin1', offset + 4, offset + 8) === 'moof')
            offsets.push(offset);
        offset += size;
    }
    return offsets;
}

/**
 * The relay's stream, read by the test itself (it does not end while its
 * source flows) and cut before its (FRAGMENTS+1)-th fragment: a stream that
 * ends cleanly, as when ffmpeg stops.
 */
function readCutStream(url: string): Promise<Buffer> {
    return new Promise((resolve, reject) => {
        const chunks: Buffer[] = [];
        let done = false;
        const request = httpRequest(url, (response) => {
            const finish = () => {
                if (done) return;
                done = true;
                clearTimeout(timer);
                request.destroy();
                const body = Buffer.concat(chunks);
                const moofs = moofOffsets(body);
                resolve(
                    body.subarray(
                        0,
                        moofs.length > FRAGMENTS
                            ? moofs[FRAGMENTS]
                            : body.length
                    )
                );
            };
            const timer = setTimeout(finish, 20_000);
            response.on('data', (chunk: Buffer) => {
                chunks.push(chunk);
                if (moofOffsets(Buffer.concat(chunks)).length > FRAGMENTS)
                    finish();
            });
            response.on('end', finish);
            response.on('error', finish);
        });
        request.on('error', reject);
        request.end();
    });
}

test('a relayed stream cut mid-episode goes on where it was, never to the next episode', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(240_000);
    await resetMockServers(request, ['xtream']);
    const app = await launchElectronApp(dataDir);
    const page = app.mainWindow;
    await routePlayableStreams(page);
    const relayAsks: string[] = [];
    let cut = false;
    let cutStart = 0;
    await page.route('**/audio-relay/**', async (route) => {
        const url = route.request().url();
        relayAsks.push(url.replace(/^.*\/audio-relay\//, ''));
        const start = Number(/[?&]start=([\d.]+)/.exec(url)?.[1] ?? 0);
        if (cut || start < 10) {
            await route.continue();
            return;
        }
        cut = true;
        cutStart = start;
        await route.fulfill({
            status: 200,
            headers: {
                'content-type': 'video/mp4',
                'cache-control': 'no-store',
            },
            body: await readCutStream(url),
        });
    });
    try {
        await page.setViewportSize({ width: 1600, height: 900 });
        await addXtreamPortal(page, { name: 'Resume Source' });
        await waitForXtreamWorkspaceReady(page);
        const playlistId = xtreamPlaylistIdFromUrl(page.url());
        if (!playlistId) throw new Error('Xtream playlist route is missing');
        // Every film the page loads, relayed or as it is; and where each
        // stream ended (its source, the element's second in it).
        await page.evaluate(() => {
            const w = window as unknown as {
                loadedSources: string[];
                endedAt: { src: string; time: number }[];
            };
            w.loadedSources = [];
            w.endedAt = [];
            document.addEventListener(
                'loadstart',
                (event) => {
                    if (event.target instanceof HTMLVideoElement)
                        w.loadedSources.push(event.target.currentSrc);
                },
                true
            );
            document.addEventListener(
                'ended',
                (event) => {
                    if (event.target instanceof HTMLVideoElement)
                        w.endedAt.push({
                            src: event.target.currentSrc,
                            time: event.target.currentTime,
                        });
                },
                true
            );
        });
        // HTML5, the one inline player; the test clip has no sound track,
        // so the PC's player hands it to the sound relay.
        await choosePlayer(page);
        await page.getByTestId('bar-tab-series').click();
        await page
            .locator('app-workspace-context-panel .category-item:visible')
            .first()
            .click();
        const card = page.locator('.category-content-layout mat-card').first();
        await expect(card).toBeVisible({ timeout: 20_000 });
        await card.click();
        const firstEpisode = page.locator('.episode-item').first();
        await expect(firstEpisode).toBeVisible({ timeout: 20_000 });
        await firstEpisode.click();
        await expect
            .poll(
                () =>
                    video(page).evaluate((element: HTMLVideoElement) =>
                        element.currentSrc.includes('/audio-relay/')
                    ),
                { timeout: 30_000 }
            )
            .toBe(true);
        const episode = await page.evaluate(
            () =>
                (window as unknown as { loadedSources: string[] }).loadedSources
                    .map(
                        (src) =>
                            /\/series\/[^/]+\/[^/]+\/(\d+)\./.exec(src)?.[1]
                    )
                    .find(Boolean) ?? null
        );
        expect(episode).not.toBeNull();

        // The player's own key (→, 5 s) moves the relay to 10 s, whose
        // stream is the cut one.
        await video(page).hover();
        await expect
            .poll(
                async () => {
                    if (!cut) await page.keyboard.press('ArrowRight');
                    return cut;
                },
                { timeout: 40_000, intervals: [1_500] }
            )
            .toBe(true);

        // Its 6 s played, the episode goes on by the relay from the second
        // the element reached in the cut stream...
        await expect
            .poll(() => place(page), { timeout: 40_000, intervals: [500] })
            .toBeGreaterThan(cutStart + 9);
        const restart = relayAsks.at(-1) ?? '';
        expect(relayAsks[0].split('?')[0]).toBe(restart.split('?')[0]);
        const cutEnded = await page.evaluate(
            (start) =>
                (
                    window as unknown as {
                        endedAt: { src: string; time: number }[];
                    }
                ).endedAt.find(
                    ({ src }) =>
                        Number(/[?&]start=([\d.]+)/.exec(src)?.[1] ?? -1) ===
                        start
                )?.time ?? null,
            cutStart
        );
        // The cut stream really played (24 fragments ≈ 6 s), to its end.
        expect(cutEnded).toBeGreaterThan(4);
        expect(
            Number(/[?&]start=([\d.]+)/.exec(restart)?.[1] ?? 0)
        ).toBeCloseTo(cutStart + (cutEnded ?? 0), 0);
        // ...never the next episode.
        const others = await page.evaluate(
            (own) =>
                (
                    window as unknown as { loadedSources: string[] }
                ).loadedSources.filter(
                    (src) =>
                        /\/series\//.test(src) &&
                        !new RegExp(`/${own}\\.`).test(src)
                ),
            episode
        );
        expect(others).toEqual([]);

        // Closed now, its place is where it was — not its length. It is
        // written in whole seconds, from the player's last time update (up to
        // a quarter second behind the element): 2 s under the place seen
        // above, as before (a 1 s gap failed: 17 saved against 17.01).
        await page.keyboard.press('Escape');
        await expect(page.locator('app-web-player-view')).toHaveCount(0, {
            timeout: 20_000,
        });
        await expect
            .poll(
                () =>
                    page.evaluate(
                        async ({ id, own }) =>
                            (
                                await window.electron.dbGetAllPlaybackPositions(
                                    id
                                )
                            ).find(
                                (row) =>
                                    row.contentType === 'episode' &&
                                    String(row.contentXtreamId) === own
                            )?.positionSeconds ?? 0,
                        { id: playlistId, own: episode }
                    ),
                { timeout: 15_000 }
            )
            .toBeGreaterThan(cutStart + 7);
        const saved = await page.evaluate(
            async ({ id, own }) =>
                (await window.electron.dbGetAllPlaybackPositions(id)).find(
                    (row) =>
                        row.contentType === 'episode' &&
                        String(row.contentXtreamId) === own
                )?.positionSeconds ?? 0,
            { id: playlistId, own: episode }
        );
        expect(saved).toBeLessThan(29);
    } finally {
        await closeElectronApp(app);
    }
});
