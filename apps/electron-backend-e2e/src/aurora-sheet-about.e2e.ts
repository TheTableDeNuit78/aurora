import type { Locator, Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import {
    routePlayableStreams,
    startAndConfirmPlayback,
} from './playable-stream-fixture';

// ---------------------------------------------------------------------------
// H26 4-3 (Hugo, 26 Nov 2026 at 23:48: « quand je regarde une serie/film le
// a propos est decale a droite comme le screen », his capture: « À propos »
// from x ≈ 508, the episodes, « Distribution et équipe » and « Séries
// similaires » from x ≈ 59). The sheet's « À propos » — shown while it plays
// (`portal-detail-shell.component.html`, `isWatch()`) — sat in IPTVnator's
// 1 400 px column, centred (#1127), while everything else on the sheet runs
// on the page's gutter (`--detail-gutter`, the old sheet's `--gouttiere`).
// It now runs on that gutter too: its divider and its text start where the
// player, the episodes and the rows do, and end where they end, at any width.
// ---------------------------------------------------------------------------

interface Column {
    readonly left: number;
    readonly right: number;
}

/** The content box of `element`: its border box less its side paddings. */
async function contentColumn(element: Locator): Promise<Column> {
    return element.evaluate((node) => {
        const box = node.getBoundingClientRect();
        const style = getComputedStyle(node);
        return {
            left: Math.round(box.left + parseFloat(style.paddingLeft)),
            right: Math.round(box.right - parseFloat(style.paddingRight)),
        };
    });
}

/** Lets the browse↔watch morph and the fade-ins settle (300 ms at most). */
async function settle(page: Page): Promise<void> {
    await page.evaluate(() =>
        Promise.race([
            Promise.all(
                document
                    .getAnimations()
                    .filter(
                        (animation) =>
                            animation.effect?.getTiming().iterations !==
                            Infinity
                    )
                    .map((animation) =>
                        animation.finished.catch(() => undefined)
                    )
            ),
            new Promise((resolve) => setTimeout(resolve, 2_000)),
        ])
    );
}

/** At each width: « À propos » on the player's column, and the episodes'. */
async function expectAboutOnTheGutter(
    page: Page,
    kind: 'film' | 'series'
): Promise<void> {
    const about = page.locator('app-content-about .about');
    const player = page.locator('.shell__player--active');
    for (const width of [1280, 2100]) {
        const label = `${kind} at ${width}px`;
        await page.setViewportSize({ width, height: 900 });
        await settle(page);
        await expect(about, label).toBeVisible();
        const playerColumn = await contentColumn(player);
        const aboutBox = await about.boundingBox();
        const heading = await page
            .locator('app-content-about .about__heading')
            .boundingBox();
        // The divider (its border box) and the heading: the player's column.
        expect(
            {
                left: Math.round(aboutBox?.x ?? -1),
                right: Math.round((aboutBox?.x ?? 0) + (aboutBox?.width ?? 0)),
            },
            label
        ).toEqual(playerColumn);
        expect(Math.round(heading?.x ?? -1), label).toBe(playerColumn.left);
        // NV-S2-4 (29 Nov 2026): « (2026) » after the title, dim as in the
        // sheet's heading (aurora-movie-sheet-look), not the title's white.
        await expect(
            page.locator('app-content-about .about__title-line .details__year'),
            label
        ).toHaveCSS('color', 'rgb(148, 148, 164)');
        // The episodes and the rows: the same column, give or take the 1 px
        // their own sub-pixel boxes round to (53 for 54 at 1280 px, seen on
        // 27 Nov 2026) — Hugo's « À propos » sat ~450 px off.
        if (kind === 'series') {
            const episodes = await page
                .getByTestId('episodes-heading')
                .boundingBox();
            expect(
                Math.abs(Math.round(episodes?.x ?? -100) - playerColumn.left),
                label
            ).toBeLessThanOrEqual(1);
        }
        const extras = page.locator('.shell__extras');
        if (await extras.isVisible()) {
            const rows = await contentColumn(extras);
            expect(
                Math.abs(rows.left - playerColumn.left),
                label
            ).toBeLessThanOrEqual(1);
            expect(
                Math.abs(rows.right - playerColumn.right),
                label
            ).toBeLessThanOrEqual(1);
        }
        // The capture shows « À propos » beside what sits above it.
        await about.scrollIntoViewIfNeeded();
        await page.screenshot({
            path: test.info().outputPath(`about-${kind}-${width}.png`),
        });
    }
}

test.describe('Aurora: « À propos » on the sheet’s gutter (H26 4-3)', () => {
    test('a series and a film playing in their sheet: « À propos » starts and ends where the player and the episodes do', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(240_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        await routePlayableStreams(page);
        try {
            await page.setViewportSize({ width: 1600, height: 900 });
            await addXtreamPortal(page, { name: 'About Source' });
            await waitForXtreamWorkspaceReady(page);

            // A series: its first episode plays in the sheet.
            await page.getByTestId('bar-tab-series').click();
            await page
                .locator('app-workspace-context-panel .category-item:visible')
                .first()
                .click();
            const show = page
                .locator('.category-content-layout mat-card')
                .first();
            await expect(show).toBeVisible({ timeout: 20_000 });
            await show.click();
            const firstEpisode = page.locator('.episode-item').first();
            await expect(firstEpisode).toBeVisible({ timeout: 20_000 });
            await startAndConfirmPlayback(page, () => firstEpisode.click());
            await expect(page.locator('.shell__player--active')).toBeVisible();
            await expectAboutOnTheGutter(page, 'series');

            // A film: « Lire » plays it in the sheet.
            await page.setViewportSize({ width: 1600, height: 900 });
            await page.getByTestId('bar-tab-movies').click();
            await page
                .locator('app-workspace-context-panel .category-item:visible')
                .first()
                .click();
            const film = page
                .locator('.category-content-layout mat-card')
                .first();
            await expect(film).toBeVisible({ timeout: 20_000 });
            await film.click();
            const play = page.locator('[data-testid="vod-primary-action"]');
            await expect(play).toBeEnabled({ timeout: 20_000 });
            await startAndConfirmPlayback(page, () => play.click());
            await expect(page.locator('.shell__player--active')).toBeVisible();
            await expectAboutOnTheGutter(page, 'film');
        } finally {
            await closeElectronApp(app);
        }
    });
});
