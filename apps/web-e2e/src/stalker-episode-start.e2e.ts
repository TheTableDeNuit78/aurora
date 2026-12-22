import { expect, test } from './fixtures';
import { configureMockProviderBackend } from './provider-target-route';
import {
    findEmbeddedSeriesItem,
    openEmbeddedSeriesItem,
} from './stalker-embedded-series.fixture';
import {
    addStalkerPortal,
    EMBEDDED_SERIES_MAC,
    interceptStalkerRequests,
    MOCK_SERVER,
} from './stalker-portal.fixture';
import { selectWebPlayer } from './xtream-series-playback.fixture';

/**
 * 3R-EPISODE-ROND-DEMARRAGE-F4 (C507 B): a Stalker episode asks its portal
 * for a link (create_link) at every start. While that link is on its way,
 * the episode's row spins in place of ▶ and takes no second click, as a
 * channel does in Direct; the player's first picture ends it, and the row
 * tells the episode plays.
 *
 * The embedded-series scenario is the mock's only Stalker series that plays
 * straight from create_link (its episodes carry the item's own command);
 * stalker.e2e.ts resets that MAC's favorites and cache, which this test
 * never reads.
 */
test.use({ serviceWorkers: 'block' });

test('@web @stalker @playback an episode spins on its row while its portal link is on its way, then plays', async ({
    page,
    request,
}, testInfo) => {
    test.setTimeout(120_000);
    await configureMockProviderBackend(page);
    await interceptStalkerRequests(page);
    const mediaUrl = `${MOCK_SERVER}/stream/tv-video.webm`;
    let releaseLink!: () => void;
    const linkHeld = new Promise<void>((resolve) => (releaseLink = resolve));
    let linksAsked = 0;
    // Registered last, so asked first: create_link waits for the test.
    await page.route('**/localhost:3000/stalker**', async (route) => {
        const params = new URL(route.request().url()).searchParams;
        if (params.get('action') !== 'create_link') return route.fallback();
        linksAsked += 1;
        await linkHeld;
        return route.fulfill({
            json: { payload: { js: { cmd: mediaUrl } } },
        });
    });
    await selectWebPlayer(page, 'HTML5 video player');
    await page.goto('/');
    const { embeddedItem, episodeCount } =
        await findEmbeddedSeriesItem(request);
    await addStalkerPortal(page, {
        name: 'Episode start portal',
        mac: EMBEDDED_SERIES_MAC,
    });
    await openEmbeddedSeriesItem(page, embeddedItem.name, episodeCount);

    const row = page.locator('app-episode-item').filter({
        has: page.getByRole('heading', { name: 'Episode 1', exact: true }),
    });
    const target = row.getByTestId('episode-play-target');
    const spinner = row.locator('mat-progress-spinner');
    const video = page.locator('app-portal-inline-player video');
    await expect(row).toHaveCount(1);
    await expect(spinner).toHaveCount(0);

    await target.click();
    await expect.poll(() => linksAsked).toBe(1);
    // The before/after capture (notes/captures-cases): the row while its
    // link is held. It waits for the spinner at most 3 s, then shoots
    // before any check, so the old code (no spinner) gives its own; shot
    // at once, it showed the row before it redrew (19:08, no spinner yet).
    await spinner
        .waitFor({ state: 'visible', timeout: 3_000 })
        .catch(() => undefined);
    // The veil over the still fades in (opacity 130 ms, scale 220 ms):
    // shot before its end, the spinner hardly shows (19:20). Its own
    // transitions only (the spinner turns for ever), 1 s at most.
    await row
        .locator('.episode-item__play')
        .evaluate((veil) =>
            Promise.race([
                Promise.all(veil.getAnimations().map((a) => a.finished)),
                new Promise((done) => setTimeout(done, 1_000)),
            ])
        )
        .catch(() => undefined);
    await page.screenshot({
        path:
            process.env['CAPTURE_PNG'] ||
            testInfo.outputPath('episode-start.png'),
    });
    await expect(spinner).toBeVisible();
    await expect(target).toHaveAttribute('aria-disabled', 'true');
    await expect(video).toHaveCount(0);
    // A second click on the spinning row starts nothing more (dispatched:
    // Playwright waits on an aria-disabled element as on a disabled one).
    await target.dispatchEvent('click');

    releaseLink();
    await expect(video.first()).toBeVisible();
    await expect
        .poll(() =>
            video
                .first()
                .evaluate(
                    (element) => (element as HTMLVideoElement).currentTime
                )
        )
        .toBeGreaterThan(0);
    // Its first picture ends the spinner: the row tells it plays.
    await expect(spinner).toHaveCount(0);
    await expect(row).toHaveClass(/episode-item--playing/);
    await expect(target).not.toHaveAttribute('aria-disabled', 'true');
    expect(linksAsked).toBe(1);
});
