import { join } from 'node:path';
import {
    addXtreamPortal,
    clickCategoryByNameExact,
    clickGridListCardByTitle,
    closeElectronApp,
    expect,
    launchElectronApp,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
    workspaceRoot,
} from './electron-test-fixtures';
import { closeInlinePlayer } from './playable-stream-fixture';
import {
    fetchXtreamSeriesFixture,
    fetchXtreamVodFixture,
    getXtreamTitle,
    pickDistinctTitles,
} from './portal-mock-fixtures';
import { expectTextContrast } from './theme-contrast';

/**
 * `multisrc1` and `multisrc2` are two distinct credential pairs that share one
 * faker seed, so both portals generate an IDENTICAL catalog. That overlap is
 * the whole premise of this feature: the same movie in two playlists, and the
 * same series.
 */
const portalA = { username: 'multisrc1', password: 'multisrc1' };
const portalB = { username: 'multisrc2', password: 'multisrc2' };

test.describe('VOD multi-source', () => {
    test('offers no other sources when only one playlist has the movie, then the same movie from another playlist and switches to it, as an episode does', async ({
        dataDir,
        request,
    }) => {
        // A silent movie, then a silent episode: twelve seconds each.
        test.setTimeout(120_000);
        await resetMockServers(request, ['xtream']);
        const vodFixture = await fetchXtreamVodFixture(request, portalA);
        const [movieTitle] = pickDistinctTitles(
            vodFixture.items,
            getXtreamTitle
        );
        const seriesFixture = await fetchXtreamSeriesFixture(request, portalA);
        const [seriesTitle] = pickDistinctTitles(
            seriesFixture.items,
            getXtreamTitle
        );
        const app = await launchElectronApp(dataDir);
        const message = app.mainWindow.locator('mat-snack-bar-container');
        /** B's copy lets the request in, then sends nothing: A's follows. */
        const silenceB = async (kind: 'movie' | 'series') => {
            await app.mainWindow.route(
                `**/${kind}/multisrc2/**`,
                () => undefined
            );
            await app.mainWindow.route(`**/${kind}/multisrc1/**`, (route) =>
                route.fulfill({
                    path: join(
                        workspaceRoot,
                        'apps/web-e2e/src/fixtures/playback/episode.webm'
                    ),
                    contentType: 'video/webm',
                })
            );
        };
        const expectSwitchToA = async (what: string, clickedAt: number) => {
            await expect(message).toContainText('Multi Source A', {
                timeout: 25_000,
            });
            await expect
                .poll(
                    () =>
                        app.mainWindow
                            .locator('app-portal-inline-player video')
                            .evaluate(
                                (video: HTMLVideoElement) => video.currentTime
                            ),
                    { timeout: 10_000 }
                )
                .toBeGreaterThan(0);
            const withoutPicture = (Date.now() - clickedAt) / 1_000;
            console.log(`SEEN silent ${what}: ${withoutPicture} s`);
            // Twelve seconds of silence, then the other copy opens.
            expect(withoutPicture).toBeGreaterThan(11);
            expect(withoutPicture).toBeLessThan(20);
        };
        const openMovie = async () => {
            await app.mainWindow
                .getByRole('link', { name: 'Movies', exact: true })
                .click();
            await clickCategoryByNameExact(
                app.mainWindow,
                vodFixture.categoryName
            );
            await clickGridListCardByTitle(app.mainWindow, movieTitle);
            await app.mainWindow.waitForURL(
                /\/workspace\/xtreams\/[^/]+\/vod\/[^/]+\/[^/]+$/
            );
        };

        try {
            await addXtreamPortal(app.mainWindow, {
                ...portalA,
                name: 'Multi Source A',
            });
            await waitForXtreamWorkspaceReady(app.mainWindow);
            await openMovie();

            // The action row must look exactly as it did before this feature.
            await expect(
                app.mainWindow.locator('.play-btn').first()
            ).toBeVisible({ timeout: 20000 });
            await app.mainWindow
                .locator('[data-testid="vod-more-menu"]')
                .click();
            await expect(
                app.mainWindow.locator('[data-test-id="vod-menu-copy-url"]')
            ).toBeVisible();
            await expect(
                app.mainWindow.locator('[data-test-id="vod-menu-sources"]')
            ).toHaveCount(0);
            await app.mainWindow.keyboard.press('Escape');
            await expect(
                app.mainWindow.locator('[data-test-id="vod-more-menu"]')
            ).toHaveCount(0);

            // The second portal is what makes an alternative exist at all.
            await addXtreamPortal(app.mainWindow, {
                ...portalB,
                name: 'Multi Source B',
            });
            await waitForXtreamWorkspaceReady(app.mainWindow);
            await openMovie();

            // Discovery is lazy, so the "Other sources" row of the "…" menu
            // appears after the detail view.
            const more = app.mainWindow.locator(
                '[data-testid="vod-more-menu"]'
            );
            await expect(more).toBeVisible({ timeout: 20000 });
            await more.click();
            const sourcesRow = app.mainWindow.locator(
                '[data-test-id="vod-menu-sources"]'
            );
            await expect(sourcesRow).toBeVisible({ timeout: 20000 });
            // The hint counts the alternatives: the same film in the other
            // portal, not the route's own copy.
            await expect(sourcesRow).toContainText('1');

            await sourcesRow.click();

            // Both the playing source and the alternative are listed.
            const rows = app.mainWindow.locator('app-vod-source-row');
            await expect(rows).toHaveCount(2);
            // Portal B was added last and is active, so A is the alternative.
            await expect(
                rows.filter({ hasText: 'Multi Source A' })
            ).toHaveCount(1);
            // The playing row must name its playlist, never a raw UUID.
            await expect(
                rows.filter({ hasText: 'Multi Source B' })
            ).toHaveCount(1);

            // In a new profile, the app changes source by itself.
            await expect(
                app.mainWindow
                    .locator('app-vod-sources-menu')
                    .getByRole('switch')
            ).toBeChecked();

            // The sources are wider than the menu they replace: the panel is
            // placed again, whole inside the window.
            const panel = app.mainWindow.locator(
                '[data-test-id="vod-more-menu"]'
            );
            const box = await panel.boundingBox();
            const width = await app.mainWindow.evaluate(() => innerWidth);
            expect(box?.x).toBeGreaterThanOrEqual(12);
            expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(
                width
            );

            await app.mainWindow.keyboard.press('Escape');
            await expect(panel).toHaveCount(0);
            await silenceB('movie');
            await app.mainWindow.locator('.play-btn').first().click();
            const clickedAt = Date.now();
            const trigger = app.mainWindow.locator(
                'app-portal-inline-player .sources-chip'
            );
            await expect(trigger).toBeVisible();
            await trigger.click();
            await expect(trigger).toHaveAttribute('aria-expanded', 'true');
            await expect(trigger).toHaveCSS('border-top-left-radius', '10px');
            await expectTextContrast(trigger.locator('.sources-chip__label'));
            await expectTextContrast(trigger.locator('.sources-chip__count'));
            await app.mainWindow.keyboard.press('Escape');
            await expect(trigger).toHaveAttribute('aria-expanded', 'false');

            await expectSwitchToA('movie', clickedAt);

            // An episode too, though its page lists no source. The movie's
            // message is gone first: the episode's says the same name.
            await closeInlinePlayer(app.mainWindow);
            await expect(message).toHaveCount(0, { timeout: 15_000 });
            await silenceB('series');
            await app.mainWindow
                .getByRole('link', { name: 'Series', exact: true })
                .click();
            await clickCategoryByNameExact(
                app.mainWindow,
                seriesFixture.categoryName
            );
            await clickGridListCardByTitle(app.mainWindow, seriesTitle);
            const episode = app.mainWindow.locator('.episode-item').first();
            await expect(episode).toBeVisible({ timeout: 20_000 });
            await episode.click();
            await expectSwitchToA('episode', Date.now());
        } finally {
            await closeElectronApp(app);
        }
    });
});
