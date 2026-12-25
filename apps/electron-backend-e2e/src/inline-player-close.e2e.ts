import {
    addXtreamPortal,
    clickCategoryByNameExact,
    clickGridListCardByTitle,
    closeElectronApp,
    defaultXtreamPassword,
    defaultXtreamUsername,
    expect,
    launchElectronApp,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import { closeInlinePlayer } from './playable-stream-fixture';
import {
    fetchXtreamVodFixture,
    getXtreamTitle,
    pickDistinctTitles,
} from './portal-mock-fixtures';

// 3R-E2E-XTREAM-SELECTION-PRESERVATION-INSTABLE-F1 (15 Dec 2026): under load,
// xtream-selection-preservation clicked « Close player » after a few seconds
// of playback with a still mouse; the header had faded 3 s after the last
// mouse activity (idle-controls-visibility.ts) and let clicks through, so
// Playwright saw « section.player-shell intercepts pointer events » until its
// timeout. This test sets that trap on purpose, every time, then closes the
// player with the shared helper the e2e use.
test('closes the inline player once its header has faded under a still mouse', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(120_000);
    await resetMockServers(request, ['xtream']);
    const vodFixture = await fetchXtreamVodFixture(request, {
        username: defaultXtreamUsername,
        password: defaultXtreamPassword,
    });
    const [movieTitle] = pickDistinctTitles(vodFixture.items, getXtreamTitle);
    const app = await launchElectronApp(dataDir);

    try {
        const page = app.mainWindow;
        await addXtreamPortal(page);
        await waitForXtreamWorkspaceReady(page);
        // The process that plays sound is there before the first film, which
        // no longer waits for it (5-FILM-1ER-LANCE-PLUS-LENT-F7).
        await expect
            .poll(
                () =>
                    app.electronApp.evaluate(({ app: main }) =>
                        main
                            .getAppMetrics()
                            .map(({ serviceName }) => serviceName)
                    ),
                { timeout: 20_000 }
            )
            .toContain('audio.mojom.AudioService');
        await page.getByRole('link', { name: 'Movies', exact: true }).click();
        await clickCategoryByNameExact(page, vodFixture.categoryName);
        await clickGridListCardByTitle(page, movieTitle);
        await page.waitForURL(
            /\/workspace\/xtreams\/[^/]+\/vod\/[^/]+\/[^/]+$/
        );
        await page.locator('button.play-btn').first().click();

        const player = page.locator('app-portal-inline-player');
        const header = player.locator('.player-shell__header');
        await expect(player.locator('app-web-player-view').first()).toBeVisible(
            { timeout: 20_000 }
        );
        // The mouse leaves the player and stays still: the header fades and
        // no longer takes clicks — the state the old click fell into.
        await page.mouse.move(1, 1);
        await expect(header).toHaveClass(/player-shell__header--idle/, {
            timeout: 10_000,
        });
        await expect(header).toHaveCSS('pointer-events', 'none');

        await closeInlinePlayer(page);
        await expect(player.locator('.player-shell')).toHaveCount(0);
    } finally {
        await closeElectronApp(app);
    }
});
