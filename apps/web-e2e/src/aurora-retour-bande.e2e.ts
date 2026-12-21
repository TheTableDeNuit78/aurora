import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import {
    addXtreamPortal,
    DEFAULT_PASSWORD,
    DEFAULT_USERNAME,
    interceptXtreamRequests,
    MOCK_SERVER,
    playFirstSeriesEpisode,
    rewriteSeriesEpisodesToMp4,
    routeEpisodeClip,
    selectWebPlayer,
} from './xtream-series-playback.fixture';

// 3R-LECTEUR-RETOUR-COUVRE-TITRE-DEFILE-F4 (seen by the 4 on 12 Dec 2026 at
// 23:46, a playing film's page scrolled a few pixels: « Retour » covered
// « En lecture » and the title). A sheet runs under the bar and the 38px band
// where Back hangs (C263 a); the bar took its background over the page, the
// band never did, and at rest the bar kept clear for 38px of scroll while the
// text ran under Back. The band now takes the bar's background, in its
// states, and both take it from the sheet's first pixels.

const BACK =
    'app-workspace-shell-header [data-test-id="workspace-header-back"]';

/** The band (the rail host's `::after`) and the bar, read in one call. */
function bandAndBar(page: Page) {
    return page.locator('app-workspace-shell-rail').evaluate((host) => {
        const band = getComputedStyle(host, '::after');
        const bar = getComputedStyle(host.querySelector('.app-rail')!);
        return {
            classes: [...host.classList]
                .filter((name) => name.startsWith('back-band'))
                .sort(),
            content: band.content,
            top: band.top,
            height: band.height,
            background: band.backgroundColor,
            filter: band.backdropFilter,
            hostHeight: `${host.getBoundingClientRect().height}px`,
            barBackground: bar.backgroundColor,
            barFilter: bar.backdropFilter,
        };
    });
}

/** The sheet scrolled to `top`, its scroll settled and every fade ended. */
async function scrollSheet(page: Page, top: number): Promise<void> {
    const sheet = page.locator('app-portal-detail-shell');
    await sheet.evaluate((el, y) => el.scrollTo(0, y), top);
    await expect.poll(() => sheet.evaluate((el) => el.scrollTop)).toBe(top);
    await settle(page);
}

/** Every finite animation and transition of the page ended. */
async function settle(page: Page): Promise<void> {
    await page.evaluate(() =>
        Promise.all(
            document
                .getAnimations()
                .filter(
                    (animation) =>
                        animation.effect?.getComputedTiming().iterations !==
                        Infinity
                )
                .map((animation) => animation.finished.catch(() => null))
        )
    );
}

/** The top of the window: the bar, the band and what runs under them. */
const TOP = { x: 0, y: 0, width: 1440, height: 260 };

test.describe('the band under the bar where Back hangs', () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    test('@xtream takes the bar’s background while a playing episode scrolls under it', async ({
        page,
        request,
    }, testInfo) => {
        test.setTimeout(90_000);
        await request.post(
            `${MOCK_SERVER}/reset?username=${DEFAULT_USERNAME}&password=${DEFAULT_PASSWORD}`
        );
        await page.goto('/');
        await interceptXtreamRequests(page);
        await routeEpisodeClip(page);
        await rewriteSeriesEpisodesToMp4(page);
        await selectWebPlayer(page, 'HTML5 video player');
        const { video } = await playFirstSeriesEpisode(page, request);
        await expect(video).toBeVisible({ timeout: 15_000 });
        await video.evaluate((element: HTMLVideoElement) => element.pause());
        await expect(page.locator(BACK)).toBeVisible();
        await expect(
            page.locator('.workspace-shell.sheet-under-bar')
        ).toHaveCount(1);

        // The sheet in its watch state, its hero collapsed and every fade
        // ended: read while the hero (~400px) was still open, the title sat
        // that much lower and the scroll overshot it (-279px, the same on the
        // old code and the new: the essay of 16 Dec 2026 at 03:38).
        await expect(
            page.locator('app-portal-detail-shell.shell-host--watch')
        ).toHaveCount(1);
        await expect(page.locator('.shell__hero--collapsed')).toHaveCount(1);
        await settle(page);

        // The defect's own scene: the player's title scrolled into the band
        // (below the bar's 90px, above the band's foot at 128px), from
        // wherever the sheet stands.
        const title = page.locator(
            'app-portal-inline-player .player-shell__title'
        );
        await expect(title).toBeVisible();
        const atRest = await title.boundingBox();
        expect(atRest).not.toBeNull();
        const startTop = await page
            .locator('app-portal-detail-shell')
            .evaluate((el) => el.scrollTop);
        await scrollSheet(page, startTop + Math.round(atRest!.y) - 105);
        await page.screenshot({
            path: testInfo.outputPath('retour-bande-lecture-aurora.png'),
            clip: TOP,
        });
        const heading = await title.boundingBox();
        expect(heading).not.toBeNull();
        expect(heading!.y).toBeGreaterThan(90);
        expect(heading!.y).toBeLessThan(128);

        // Aurora: the bar's 90 % ground and its 18px blur, on the band too.
        const aurora = await bandAndBar(page);
        expect(aurora.barFilter).toBe('blur(18px)');
        expect(aurora).toEqual({
            ...aurora,
            classes: ['back-band'],
            content: '""',
            top: aurora.hostHeight,
            height: '38px',
            background: aurora.barBackground,
            filter: aurora.barFilter,
        });

        // At the top of the page, still playing: the band stays the bar's.
        await scrollSheet(page, 0);
        const rest = await bandAndBar(page);
        expect(rest.classes).toEqual(['back-band']);
        expect(rest.background).toBe(rest.barBackground);
    });

    test('@xtream stays clear with the bar over the sheet’s image, and takes its background from the first pixels', async ({
        page,
        request,
    }, testInfo) => {
        test.setTimeout(60_000);
        const credentials = new URLSearchParams({
            username: DEFAULT_USERNAME,
            password: DEFAULT_PASSWORD,
        });
        await request.post(`${MOCK_SERVER}/reset?${credentials}`);
        const [category] = (await (
            await request.get(
                `${MOCK_SERVER}/player_api.php?${credentials}&action=get_series_categories`
            )
        ).json()) as Array<{ category_id: string; category_name: string }>;
        await page.goto('/');
        await interceptXtreamRequests(page);
        await addXtreamPortal(page);
        await page.goto(page.url().replace(/\/vod.*$/, '/series'));
        await page
            .locator('.context-panel .category-item')
            .filter({ hasText: category.category_name })
            .first()
            .click();
        await page.locator('app-grid-list mat-card').first().click();
        const sheet = page.locator('app-portal-detail-shell');
        await expect(sheet.getByRole('heading', { level: 1 })).toBeVisible({
            timeout: 15_000,
        });
        await expect(page.locator(BACK)).toBeVisible();
        await expect(
            page.locator('.workspace-shell.sheet-under-bar')
        ).toHaveCount(1);
        await settle(page);

        // At rest: the image under the bar and the band, both clear.
        await page.screenshot({
            path: testInfo.outputPath('retour-bande-fiche-repos.png'),
            clip: TOP,
        });
        await expect
            .poll(() => bandAndBar(page))
            .toMatchObject({
                classes: ['back-band', 'back-band--clear'],
                background: 'rgba(0, 0, 0, 0)',
                barBackground: 'rgba(0, 0, 0, 0)',
            });

        // Four pixels down, the clear zone's top has passed the band's foot:
        // the bar and the band take their background together (they waited
        // for 38px before, while the text ran under Back).
        await scrollSheet(page, 4);
        await page.screenshot({
            path: testInfo.outputPath('retour-bande-fiche-4px.png'),
            clip: TOP,
        });
        const scrolled = await bandAndBar(page);
        expect(scrolled.classes).toEqual(['back-band']);
        expect(scrolled.barBackground).not.toBe('rgba(0, 0, 0, 0)');
        expect(scrolled.background).toBe(scrolled.barBackground);
        expect(scrolled.filter).toBe(scrolled.barFilter);

        // Back at the top: both clear again over the image.
        await scrollSheet(page, 0);
        await expect
            .poll(() => bandAndBar(page))
            .toMatchObject({
                classes: ['back-band', 'back-band--clear'],
                background: 'rgba(0, 0, 0, 0)',
            });
    });
});
