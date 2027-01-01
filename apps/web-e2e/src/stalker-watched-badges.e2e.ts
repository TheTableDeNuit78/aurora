import { titledName } from './accessible-names';
import { expect, test } from './fixtures';
import { configureMockProviderBackend } from './provider-target-route';
import {
    addStalkerPortal,
    interceptStalkerRequests,
    MOCK_SERVER,
} from './stalker-portal.fixture';
import { selectWebPlayer } from './xtream-series-playback.fixture';

// « Masquer les films vus » left with « Refine » (C170 a, Hugo, 28 Nov 2026 at
// 21:44): a watched Stalker movie stays in its catalog, and its watched badge
// tells it. Before: `stalker-hide-watched.e2e.ts`, which read the same marks
// through the cards it hid; its three paging cases (sparse, delayed and
// completed-only pages) only ever ran with the cards hidden, and left with it
// — the paging itself keeps its unit tests.

test.use({ serviceWorkers: 'block' });

// « Watched », the pill of every account's card (the page is one since #3306).
const BADGE = '[data-test-id="grid-card-seen"]';

test('@web @pwa @stalker @playback @persistence a watched movie keeps its card and shows its badge: marked by hand, unmarked, then completed in the inline player', async ({
    page,
}) => {
    test.setTimeout(180_000);
    await configureMockProviderBackend(page);
    await interceptStalkerRequests(page);
    await selectWebPlayer(page, 'HTML5 video player');
    await page.goto('/');
    await addStalkerPortal(page, {
        name: 'Inline completion',
        mac: '00:1A:79:AF:10:05',
    });
    const portalUrl = page.url();

    await test.step('a manually watched movie shows its badge after detail return, and unmarked loses it', async () => {
        const cards = page.locator('app-grid-list mat-card');
        await expect(cards.first()).toBeVisible();
        // The card's name starts with the title under its poster; « Watched »,
        // once marked, and its rating follow.
        const shownTitle = cards.first().locator('.title');
        await expect(shownTitle).toHaveText(/\S/);
        const title = ((await shownTitle.textContent()) ?? '').trim();
        const card = page
            .locator('app-grid-list')
            .getByRole('button', { name: titledName(title) });
        await expect(card).toHaveCount(1);
        await expect(card.locator(BADGE)).toHaveCount(0);
        const watched = page.getByTestId('vod-watched-toggle');
        for (const mark of [true, false]) {
            await card.click();
            await expect(watched).toBeEnabled();
            await expect(watched).toHaveAttribute(
                'aria-pressed',
                String(!mark)
            );
            await watched.click();
            await expect(watched).toHaveAttribute('aria-pressed', String(mark));
            await page
                .locator('[data-test-id="workspace-header-back"]')
                .click();
            await expect(card).toHaveCount(1);
            await expect(card.locator(BADGE)).toHaveCount(mark ? 1 : 0);
        }
    });

    // From here the portal has one movie, which plays.
    const mediaUrl = `${MOCK_SERVER}/stream/tv-video.webm`;
    await page.route('**/stalker?**', async (route) => {
        const url = new URL(route.request().url());
        if (url.searchParams.get('type') !== 'vod') return route.fallback();
        if (url.searchParams.get('action') === 'get_ordered_list')
            return route.fulfill({
                json: {
                    payload: {
                        js: {
                            data: [
                                {
                                    id: '42',
                                    name: 'Inline completion fixture',
                                    cmd: mediaUrl,
                                    use_http_tmp_link: 0,
                                    use_load_balancing: 0,
                                },
                            ],
                            total_items: 1,
                        },
                    },
                },
            });
        if (url.searchParams.get('action') === 'create_link')
            return route.fulfill({
                json: { payload: { js: { cmd: mediaUrl } } },
            });
        return route.fallback();
    });
    await test.step('a movie completed in the inline player keeps its card, with its watched badge, on return to the catalog', async () => {
        await page.goto(portalUrl);
        const cards = page.locator('app-grid-list mat-card');
        await expect(cards).toHaveCount(1);
        // Nothing left to hide it with.
        await expect(page.locator('.refine-action')).toHaveCount(0);
        // The web config reads `data-testid`: the app's ids are `data-test-id`.
        await expect(
            page.locator('[data-test-id="catalog-hide-watched"]')
        ).toHaveCount(0);
        // Stalker's header has no list (catalog-sorting): the page's title shows.
        await expect(page.locator('h1.catalog-page-title')).toBeVisible();
        await expect(cards.first().locator(BADGE)).toHaveCount(0);
        await cards.first().click();
        await page.getByRole('button', { name: 'Play', exact: true }).click();
        const video = page.locator('app-portal-inline-player video').first();
        await expect(video).toBeVisible();
        await expect
            .poll(() =>
                video.evaluate(
                    (element) => (element as HTMLVideoElement).duration
                )
            )
            .toBeGreaterThan(1);
        await video.evaluate((element) =>
            (element as HTMLVideoElement).pause()
        );
        await page.clock.install();
        await page.clock.fastForward(16_000);
        await video.evaluate((element) => {
            const media = element as HTMLVideoElement;
            media.currentTime = Math.floor(media.duration);
            media.dispatchEvent(new Event('timeupdate'));
        });
        await expect
            .poll(() =>
                page.evaluate(() => {
                    const positions = JSON.parse(
                        localStorage.getItem('xtream-playback-positions') ??
                            '{}'
                    ) as Record<
                        string,
                        {
                            contentXtreamId: number;
                            positionSeconds: number;
                            durationSeconds: number;
                        }[]
                    >;
                    return Object.values(positions)
                        .flat()
                        .some(
                            (row) =>
                                row.contentXtreamId === 42 &&
                                row.positionSeconds >= row.durationSeconds * 0.9
                        );
                })
            )
            .toBe(true);
        // Back steps back one level (S2-3b): the player closes on its film page,
        // then the catalog.
        const back = page.locator('[data-test-id="workspace-header-back"]');
        await back.click();
        await expect(video).toHaveCount(0);
        await expect(
            page.getByRole('heading', { name: 'Inline completion fixture' })
        ).toBeVisible();
        await back.click();
        await expect(cards).toHaveCount(1);
        await expect(cards.first().locator(BADGE)).toBeVisible();
    });
});
