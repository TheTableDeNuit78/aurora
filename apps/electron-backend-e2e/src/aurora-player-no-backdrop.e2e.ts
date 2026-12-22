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
    restartElectronApp,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import {
    fetchXtreamVodFixture,
    getXtreamTitle,
    pickDistinctTitles,
} from './portal-mock-fixtures';

const TRANSPARENT = 'rgba(0, 0, 0, 0)';

// S2-7 (Hugo, 28 Nov 2026 at 20:4x: « je veux pas de fond derrière le lecteur
// […] garder la case en cours de lecture avec le nom du titre, fermer et
// copier le flux, et avoir que le lecteur intégré, pas le fond »): the sheet's
// player had a card around it, a black stage and, with IPTVnator's « Ambient
// mode » on, a blurred copy of the poster behind the picture.
test.describe('The sheet player without a backdrop (S2-7)', () => {
    test('draws neither a card, a stage nor a blurred poster around the player', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(120_000);
        await resetMockServers(request, ['xtream']);
        const vodFixture = await fetchXtreamVodFixture(request, {
            username: defaultXtreamUsername,
            password: defaultXtreamPassword,
        });
        const [movieTitle] = pickDistinctTitles(
            vodFixture.items,
            getXtreamTitle
        );
        let app = await launchElectronApp(dataDir);

        try {
            // « Ambient mode » on, as an older version kept it (the setting
            // left the app): the backdrop must not come back from it. The
            // settings are read at start, so the app starts again with it
            // (a page reload has no file to load under Electron:
            // net::ERR_FILE_NOT_FOUND). On the player of before, this test
            // finds the card and the black stage; the blurred layer did not
            // show there with this mock's film (cause not looked for) — the
            // jest spec of portal-inline-player holds it.
            await app.mainWindow.evaluate(async () => {
                await window.electron.updateSettings({
                    playerAmbientMode: true,
                } as object);
            });
            await app.mainWindow.waitForTimeout(300);
            app = await restartElectronApp(app, dataDir);
            const page = app.mainWindow;
            await addXtreamPortal(page);
            await waitForXtreamWorkspaceReady(page);

            await page
                .getByRole('link', { name: 'Movies', exact: true })
                .click();
            await clickCategoryByNameExact(page, vodFixture.categoryName);
            await clickGridListCardByTitle(page, movieTitle);
            await page.waitForURL(
                /\/workspace\/xtreams\/[^/]+\/vod\/[^/]+\/[^/]+$/
            );
            await page.locator('button.play-btn').first().click();

            const player = page.locator('app-portal-inline-player');
            await expect(
                player.locator('app-web-player-view').first()
            ).toBeVisible({ timeout: 20_000 });
            // The bar stays: the title, « Copier » and « Fermer » (C168 a).
            await expect(player.locator('.player-shell__title')).toContainText(
                movieTitle
            );
            await expect(
                player.getByRole('button', { name: 'Close player' })
            ).toHaveCount(1);

            const looks = await player.evaluate((host) => {
                const style = (selector: string) => {
                    const element = host.querySelector(selector);
                    if (!element) {
                        return null;
                    }
                    const computed = getComputedStyle(element);
                    return {
                        background: computed.backgroundColor,
                        image: computed.backgroundImage,
                        border: computed.borderTopWidth,
                    };
                };
                return {
                    ambient: host.querySelectorAll('.player-shell__ambient')
                        .length,
                    shell: style('.player-shell'),
                    stage: style('.player-shell__viewport'),
                };
            });
            await test.info().attach('looks', {
                body: JSON.stringify(looks, null, 2),
                contentType: 'application/json',
            });
            expect.soft(looks.ambient).toBe(0);
            expect.soft(looks.shell).toEqual({
                background: TRANSPARENT,
                image: 'none',
                border: '0px',
            });
            expect.soft(looks.stage?.background).toBe(TRANSPARENT);
            expect.soft(looks.stage?.image).toBe('none');
            await test.info().attach('lecteur', {
                body: await page.screenshot(),
                contentType: 'image/png',
            });
        } finally {
            await closeElectronApp(app);
        }
    });
});
