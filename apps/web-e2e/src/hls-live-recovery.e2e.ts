import { m3uChannels } from './m3u-channels.helpers';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { configureMockProviderBackend } from './provider-target-route';
import { selectWebPlayer } from './xtream-series-playback.fixture';
import { openAddPlaylist } from './workspace-bar.helpers';

/**
 * H26-5-1 — Hugo, 26 Nov 2026 at 23:48: « quand je regarde un direct j'ai
 * souvent : Impossible de charger le flux alors que ma co va tres bien ».
 * A live channel that plays, then whose playlist is refused for a few
 * seconds (a token that expired, a busy provider), comes back by itself,
 * without the failure panel. hls.js forgives one refusal, not three in a
 * row: that is the fatal error the player used to turn into its panel. One
 * refused from the start still shows it.
 */

const origin = 'https://hls-live-recovery.fixture.invalid';
/** Six seconds of H.264 + AAC (fixtures/README.md), replayed as each segment. */
const segment = readFileSync(
    join(__dirname, '../../xtream-mock-server/src/fixtures/live.mpegts')
);
const SEGMENT_SECONDS = 6;
const banner = '[data-test-id="playback-diagnostic-banner"]';

interface MediaCounters {
    __failurePanelSeen?: boolean;
    __emptied?: number;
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
 * A live channel: a window of three segments that slides every six seconds,
 * each after a discontinuity (the same file replayed restarts its
 * timestamps). While `state.refuse` is above 0, playlist requests answer 403.
 */
async function routeLiveChannel(page: Page) {
    const state = { refuse: 0, refused: 0 };
    const startedAt = Date.now();
    await page.route(`${origin}/**`, async (route) => {
        if (!new URL(route.request().url()).pathname.endsWith('.m3u8')) {
            return route.fulfill({ contentType: 'video/mp2t', body: segment });
        }
        if (state.refuse > 0) {
            state.refuse--;
            state.refused++;
            return route.fulfill({ status: 403, body: 'Token expired' });
        }
        const first = Math.floor(
            (Date.now() - startedAt) / 1000 / SEGMENT_SECONDS
        );
        const lines = [
            '#EXTM3U',
            '#EXT-X-VERSION:3',
            `#EXT-X-TARGETDURATION:${SEGMENT_SECONDS}`,
            `#EXT-X-MEDIA-SEQUENCE:${first}`,
            `#EXT-X-DISCONTINUITY-SEQUENCE:${first}`,
        ];
        for (let index = first; index < first + 3; index++) {
            lines.push(
                '#EXT-X-DISCONTINUITY',
                `#EXTINF:${SEGMENT_SECONDS}.0,`,
                `segment-${index}.ts`
            );
        }
        return route.fulfill({
            contentType: 'application/vnd.apple.mpegurl',
            headers: { 'Cache-Control': 'no-store' },
            body: `${lines.join('\n')}\n`,
        });
    });
    return state;
}

async function startChannel(page: Page) {
    await configureMockProviderBackend(page);
    await selectWebPlayer(page, 'HTML5 video player');
    // Whether the failure panel ever appeared, even for a moment, and the
    // element's reloads (media events do not bubble: caught while capturing).
    await page.addInitScript((selector) => {
        const counters = window as unknown as MediaCounters;
        let emptiedSincePlaying = false;
        document.addEventListener(
            'emptied',
            () => {
                counters.__emptied = (counters.__emptied ?? 0) + 1;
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
        .fill(`#EXTM3U\n#EXTINF:-1,Live recovery\n${origin}/live.m3u8`);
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
            emptied: c.__emptied ?? 0,
            playingAfterEmptied: c.__playingAfterEmptied ?? 0,
        };
    });

const currentTime = (video: ReturnType<Page['locator']>) =>
    video.evaluate((v: HTMLVideoElement) => v.currentTime);

test('@web a live channel whose playlist is refused: for a few seconds while it plays it comes back without the failure panel, before it ever played it shows it', async ({
    page,
}, testInfo) => {
    test.setTimeout(240_000);
    const state = await routeLiveChannel(page);
    const video = await startChannel(page);
    const listUrl = page.url();

    // Idea 43. jest holds its rules (`player-controls.component.live-lag.spec.ts`);
    // here, what a real engine and a real browser hold of a channel.
    await test.step('played for half a minute, it goes back in what the player holds, then to the broadcast again', async () => {
        const controls = page.locator('app-player-controls');
        const picture = (name: string) =>
            page.screenshot({
                animations: 'disabled',
                path: testInfo.outputPath(name),
            });
        await expect
            .poll(() => currentTime(video), { timeout: 30_000 })
            .toBeGreaterThan(1);
        const startedAt = await currentTime(video);
        // The oldest 15 s stay the browser's to free, then ten to go back in.
        await expect
            .poll(() => currentTime(video), { timeout: 60_000 })
            .toBeGreaterThan(startedAt + 27);
        await page
            .locator('app-html-video-player')
            .hover({ position: { x: 40, y: 40 } });
        await picture('hls-live-held.png');

        const back = controls.getByRole('button', { name: 'Back 10 seconds' });
        await expect(back).toBeEnabled();
        const { emptied } = await counters(page);
        const before = await currentTime(video);
        await back.click();
        const late = controls.locator(
            '[data-test-id="player-controls-back-to-live"]'
        );
        await expect(late).toContainText(/0:(09|1\d)/);
        const wentTo = await currentTime(video);
        expect(wentTo).toBeLessThan(before - 5);
        await picture('hls-live-went-back.png');
        await expect
            .poll(() => currentTime(video), { timeout: 15_000 })
            .toBeGreaterThan(wentTo + 1.5);

        await late.click();
        await expect(late).toHaveCount(0);
        expect(await currentTime(video)).toBeGreaterThan(before);
        // Nothing was opened again at the provider.
        expect((await counters(page)).emptied).toBe(emptied);
    });

    await test.step('refused for a few seconds while it plays, it comes back without the failure panel', async () => {
        await expect
            .poll(() => currentTime(video), { timeout: 30_000 })
            .toBeGreaterThan(1);
        await page.evaluate(() => {
            const c = window as unknown as MediaCounters;
            c.__emptied = 0;
            c.__playingAfterEmptied = 0;
        });

        // The provider refuses the playlist for a few seconds: five requests in
        // a row, past hls.js's two retries (playlistLoadPolicy), which makes the
        // error fatal; then the first reloads from the source are refused too.
        state.refuse = 5;
        await expect.poll(() => state.refused, { timeout: 30_000 }).toBe(5);
        // The element was reloaded from the source, and plays again…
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
            path: testInfo.outputPath('hls-live-recovered.png'),
        });
    });

    await test.step('refused before it ever played, it still shows the failure panel', async () => {
        state.refuse = 1_000;
        await page.goto(listUrl);
        await m3uChannels(page).first().click();

        await expect(page.locator(banner)).toBeVisible({ timeout: 30_000 });
    });
});
