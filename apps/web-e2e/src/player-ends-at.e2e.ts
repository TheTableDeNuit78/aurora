import { expect, test } from './fixtures';
import { createPwaMockIdentity } from './pwa-mock-state';
import {
    interceptXtreamRequests,
    playFirstSeriesEpisode,
    rewriteSeriesEpisodesToMp4,
    routeEpisodeClip,
    selectWebPlayer,
} from './xtream-series-playback.fixture';

/**
 * « fini à 21:32 » (idea 25, CHOISIES.md:114-117): beside the time left in
 * the dock, the clock time the title ends at, at the chosen speed. The
 * speed itself and the clock moving on during a pause are proven by the
 * component's specs; the 30 s clip rarely changes the minute.
 *
 * Tag: @xtream
 */

// Each test plays on its own account (`createPwaMockIdentity`), never on the
// shared user1: resetting user1 here regenerated it under parallel tests
// that had already read it (26 Nov 2026).
test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await interceptXtreamRequests(page);
});

test.describe('@xtream player end time', () => {
    test.skip(
        ({ browserName }) => browserName !== 'chromium',
        'DOM fullscreen assertions target Chromium'
    );

    test('writes when the episode ends beside the time left', async ({
        page,
        request,
    }, testInfo) => {
        await routeEpisodeClip(page);
        await rewriteSeriesEpisodesToMp4(page);
        await selectWebPlayer(page, 'HTML5 video player');
        const { playerView, video } = await playFirstSeriesEpisode(
            page,
            request,
            createPwaMockIdentity(testInfo.parallelIndex)
        );
        await expect(playerView.locator('app-html-video-player')).toBeVisible({
            timeout: 15_000,
        });
        await expect
            .poll(() =>
                video.evaluate((el) => (el as HTMLVideoElement).readyState)
            )
            .toBeGreaterThanOrEqual(1);

        // Wide enough for the dock's extras: a small player leaves it out.
        await playerView.hover();
        await playerView
            .getByRole('button', { name: 'Enter fullscreen' })
            .click();
        await expect
            .poll(() => page.evaluate(() => !!document.fullscreenElement))
            .toBe(true);
        await video.evaluate((el) => (el as HTMLVideoElement).pause());
        await playerView.hover();

        const endsAt = playerView.locator(
            '[data-test-id="player-controls-ends-at"]'
        );
        await expect(endsAt).toBeVisible();
        await expect(endsAt).toHaveText(/^ends at \d{2}:\d{2}(\s[AP]M)?$/u);
        // Now plus what is left, read in the page at the same moment.
        await expect
            .poll(async () => {
                const text = (await endsAt.textContent())?.trim();
                const expected = await video.evaluate((el) => {
                    const media = el as HTMLVideoElement;
                    const left =
                        (media.duration - media.currentTime) /
                        (media.playbackRate || 1);
                    return new Intl.DateTimeFormat('en', {
                        hour: '2-digit',
                        minute: '2-digit',
                    }).format(new Date(Date.now() + left * 1000));
                });
                return text === `ends at ${expected}`;
            })
            .toBe(true);
    });
});
