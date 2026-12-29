import type { Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { configureMockProviderBackend } from './provider-target-route';
import { createPwaMockIdentity } from './pwa-mock-state';
import { xtreamLiveChannel } from './xtream-live-channel.helpers';
import {
    addXtreamPortal,
    interceptXtreamRequests,
    MOCK_SERVER,
    playFirstSeriesEpisode,
    rewriteSeriesEpisodesToMp4,
    routeEpisodeClip,
    selectWebPlayer,
} from './xtream-series-playback.fixture';

/**
 * 3R-ROND-LECTEUR-COMMUN-F4 (C515 C — Hugo, 11 Dec 2026 at 18:26: « 515C »):
 * one round in the middle of the shared player while the video waits — as
 * it starts and at each cut — shown after 300 ms (never a flash), taking no
 * click; and never two rounds one over the other: while Direct shows its own
 * start round (« Compte plein » held its start, 3R-ROND-LECTEUR), the
 * player's keeps quiet, except in fullscreen, where Direct's is out of sight.
 *
 * Run: `pnpm nx run web-e2e:e2e -- --project=chromium --grep @rond-commun`
 */

test.use({ serviceWorkers: 'block' });

/** Holds the media under `/<kind>/` until the test lets it go. */
async function holdMedia(page: Page, kind: 'series' | 'live') {
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    let asked = 0;
    // Registered last, so asked first: the clip waits for the test.
    await page.route(
        (url) =>
            url.origin === MOCK_SERVER && url.pathname.startsWith(`/${kind}/`),
        async (route) => {
            asked += 1;
            await held;
            await route.fallback().catch(() => undefined);
        }
    );
    return { release, asked: () => asked };
}

/** The video plays (not paused) but has too little data to go on. */
const waits = (video: Locator) =>
    video.evaluate((element) => {
        const media = element as HTMLVideoElement;
        return !media.paused && media.readyState < 3;
    });

const SHARED_ROUND = '[data-test-id="player-waiting-round"]';

test('@xtream @rond-commun the player turns a round while the video waits, as it starts and at a cut', async ({
    page,
    request,
}, testInfo) => {
    test.setTimeout(120_000);
    await page.goto('/');
    await interceptXtreamRequests(page);
    await routeEpisodeClip(page);
    await rewriteSeriesEpisodesToMp4(page);
    await selectWebPlayer(page, 'HTML5 video player');
    const clip = await holdMedia(page, 'series');
    try {
        const { playerView, video } = await playFirstSeriesEpisode(
            page,
            request,
            createPwaMockIdentity(testInfo.parallelIndex)
        );
        await expect.poll(() => clip.asked()).toBeGreaterThan(0);
        await expect(playerView.locator('app-player-controls')).toBeAttached({
            timeout: 15_000,
        });
        await expect.poll(() => waits(video)).toBe(true);
        // The before/after capture (notes/captures-cases): the player while
        // its clip is held, once the round is fully in (300 ms late, then a
        // 150 ms fade: shot sooner, it hardly shows — the episode row's,
        // 19:20), 3 s at most, before any check, so the old code (no round)
        // gives its own (a black frame).
        await page
            .waitForFunction(
                (selector) => {
                    const round = document.querySelector(selector);
                    return (
                        round !== null &&
                        getComputedStyle(round).opacity === '1'
                    );
                },
                SHARED_ROUND,
                { timeout: 3_000 }
            )
            .catch(() => undefined);
        await page.screenshot({
            path:
                process.env['CAPTURE_PNG'] ||
                testInfo.outputPath('player-waiting-round.png'),
        });

        const round = playerView.locator(SHARED_ROUND);
        await expect(round).toBeVisible();
        // Read in the page: its look, and its middle against the middle of
        // the controls' layer, which covers the player.
        const look = await round.evaluate((element) => {
            const style = getComputedStyle(element);
            const box = element.getBoundingClientRect();
            const layer = element
                .closest('app-player-controls')
                ?.getBoundingClientRect();
            return {
                opacity: style.opacity,
                delay: style.animationDelay,
                pointerEvents: style.pointerEvents,
                width: box.width,
                height: box.height,
                offsetX: layer
                    ? box.left + box.width / 2 - (layer.left + layer.width / 2)
                    : Number.NaN,
                offsetY: layer
                    ? box.top + box.height / 2 - (layer.top + layer.height / 2)
                    : Number.NaN,
            };
        });
        expect(look.opacity).toBe('1');
        expect(look.delay).toBe('0.3s');
        expect(look.pointerEvents).toBe('none');
        expect(look.width).toBe(48);
        expect(look.height).toBe(48);
        expect(Math.abs(look.offsetX)).toBeLessThanOrEqual(1);
        expect(Math.abs(look.offsetY)).toBeLessThanOrEqual(1);

        // Its first picture ends it.
        clip.release();
        await expect
            .poll(() =>
                video.evaluate(
                    (element) => (element as HTMLVideoElement).currentTime
                )
            )
            .toBeGreaterThan(0);
        await expect(round).toHaveCount(0);

        // A cut: the browser falls short of data and says it waits — the
        // round comes back, and leaves as the video plays again.
        await video.evaluate((element) => {
            Object.defineProperty(element, 'readyState', {
                configurable: true,
                get: () => 2,
            });
            element.dispatchEvent(new Event('waiting'));
        });
        await expect(round).toBeVisible();
        await video.evaluate((element) => {
            delete (element as unknown as { readyState?: number }).readyState;
            element.dispatchEvent(new Event('playing'));
        });
        await expect(round).toHaveCount(0);
    } finally {
        clip.release();
    }
});

test('@xtream @rond-commun Direct keeps one round while « Compte plein » holds its start', async ({
    page,
    request,
}) => {
    test.setTimeout(120_000);
    const COMPTE = { username: 'plein', password: 'plein' };
    await request.post(
        `${MOCK_SERVER}/reset?username=${COMPTE.username}&password=${COMPTE.password}`
    );
    await page.route(/^https:\/\//, (route) => route.abort());
    await configureMockProviderBackend(page);
    await page.goto('/');
    await interceptXtreamRequests(page);
    await selectWebPlayer(page, 'HTML5 video player');
    await addXtreamPortal(page, { name: 'Compte plein', ...COMPTE });
    await page.goto(page.url().replace(/\/vod.*$/, '/live'));
    await page.locator('.context-panel .category-item').first().click();
    const stream = await holdMedia(page, 'live');
    try {
        const channel = xtreamLiveChannel(page).first();
        await expect(channel).toBeVisible({ timeout: 20_000 });
        await channel.click();
        const sheet = page.locator('[data-test-id="account-full-sheet"]');
        await expect(sheet).toBeVisible({ timeout: 10_000 });
        await sheet.locator('[data-test-id="account-full-start"]').click();

        const player = page.locator(
            'app-live-stream-layout app-web-player-view'
        );
        const video = player.locator('video');
        const directRound = page.locator(
            '[data-test-id="live-player-starting"]'
        );
        const sharedRound = page.locator(SHARED_ROUND);
        await expect(directRound).toBeVisible({ timeout: 15_000 });
        await expect.poll(() => stream.asked()).toBeGreaterThan(0);
        await expect.poll(() => waits(video)).toBe(true);
        // Past both rounds' 300 ms: Direct's alone.
        await page.waitForTimeout(700);
        await expect(directRound).toHaveCount(1);
        await expect(sharedRound).toHaveCount(0);

        // In fullscreen, Direct's round (beside the player) is out of sight:
        // the player's own turns.
        await player.hover();
        await player.getByRole('button', { name: 'Enter fullscreen' }).click();
        await expect
            .poll(() => page.evaluate(() => !!document.fullscreenElement))
            .toBe(true);
        await expect(sharedRound).toBeVisible();
        await page.evaluate(() => document.exitFullscreen());
        await expect
            .poll(() => page.evaluate(() => !!document.fullscreenElement))
            .toBe(false);
        await expect(sharedRound).toHaveCount(0);
        await expect(directRound).toHaveCount(1);
    } finally {
        stream.release();
    }
});
