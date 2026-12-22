import { expect, test } from './fixtures';
import { createPwaMockIdentity } from './pwa-mock-state';
import {
    interceptXtreamRequests,
    MOCK_SERVER,
    PLAY_EPISODE_TEST_TIMEOUT_MS,
    playFirstSeriesEpisode,
    rewriteSeriesEpisodesToMp4,
    routeEpisodeClip,
    selectWebPlayer,
} from './xtream-series-playback.fixture';

/**
 * « Tu regardes » (idea 24, CHOISIES.md:110-113): 3 s into a pause, the
 * picture darkens and recalls the series, the episode and its summary; the
 * playback resuming takes it away. Same mock portal and clip as
 * `xtream-series-playback.e2e.ts`.
 *
 * Tag: @xtream
 */

// The test's own account (user1's catalog and seed, `scenarios.ts`), never
// reset by anyone else: the summary read below is the one the page reads.
// On user1, a parallel test's reset regenerated it in between (26 Nov 2026).
test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await interceptXtreamRequests(page);
});

test.describe('@xtream player pause screen', () => {
    test.skip(
        ({ browserName }) => browserName !== 'chromium',
        'The fixture clip and the shared controls target Chromium'
    );

    test('recalls the series, the episode and its summary 3 s into a pause', async ({
        page,
        request,
    }, testInfo) => {
        const account = createPwaMockIdentity(testInfo.parallelIndex);
        const api = `${MOCK_SERVER}/player_api.php?${new URLSearchParams({
            username: account.username,
            password: account.password,
        })}`;
        const [category] = (await (
            await request.get(`${api}&action=get_series_categories`)
        ).json()) as Array<{ category_id: string }>;
        const [series] = (await (
            await request.get(
                `${api}&action=get_series&category_id=${category.category_id}`
            )
        ).json()) as Array<{ series_id: number }>;
        const info = (await (
            await request.get(
                `${api}&action=get_series_info&series_id=${series.series_id}`
            )
        ).json()) as {
            info: { name: string };
            episodes: Record<string, Array<{ info?: { plot?: string } }>>;
        };
        const plot = (info.episodes['1']?.[0]?.info?.plot ?? '')
            .replace(/\s+/g, ' ')
            .trim();
        expect(plot.length).toBeGreaterThan(10);

        await routeEpisodeClip(page);
        await rewriteSeriesEpisodesToMp4(page);
        await selectWebPlayer(page, 'HTML5 video player');
        const { playerView, video } = await playFirstSeriesEpisode(
            page,
            request,
            account
        );
        // Under load the journey ate the default 30 s and cut the 6 s wait
        // for the screen below (3R-E2E-PAUSE-SCREEN-DEV-CHARGE-F2): the
        // journey's own budget holds, whatever the machine.
        expect(testInfo.timeout).toBe(PLAY_EPISODE_TEST_TIMEOUT_MS);
        await expect(playerView.locator('app-html-video-player')).toBeVisible({
            timeout: 15_000,
        });
        await expect
            .poll(() =>
                video.evaluate((el) => (el as HTMLVideoElement).currentTime)
            )
            .toBeGreaterThan(0.5);

        // The 30 s clip shows « À suivre » from its start, and the screen
        // yields to the card: closed for this episode first.
        const card = playerView.locator(
            '[data-test-id="player-controls-up-next"]'
        );
        await expect(card).toBeVisible();
        await playerView
            .locator('[data-test-id="player-controls-up-next-close"]')
            .click();
        await expect(card).toHaveCount(0);

        const screen = playerView.locator(
            '[data-test-id="player-pause-screen"]'
        );
        await video.evaluate((el) => (el as HTMLVideoElement).pause());
        await expect(screen).toHaveCount(0);
        await expect(screen).toBeVisible({ timeout: 6_000 });
        await expect(screen).toContainText("You're watching");
        await expect(screen.locator('h2')).toHaveText(info.info.name.trim());
        await expect(screen.locator('h3')).toContainText('Season 1, episode 1');
        await expect(screen.locator('p')).toHaveText(plot);
        // Under the dock: a click on the picture still reaches the player.
        await expect(screen).toHaveCSS('pointer-events', 'none');
        const width = await playerView.evaluate(
            (el) => el.getBoundingClientRect().width
        );
        testInfo.annotations.push({
            type: 'player width',
            description: `${Math.round(width)} px`,
        });
        await page.screenshot({
            path: testInfo.outputPath('pause-screen.png'),
        });

        await video.evaluate((el) => (el as HTMLVideoElement).play());
        await expect(screen).toHaveCount(0);
    });
});
