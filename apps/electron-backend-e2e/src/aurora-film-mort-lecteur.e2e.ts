import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import { streamsAsked } from './support/streams-asked';

// ---------------------------------------------------------------------------
// C425 B (Hugo, 9 Dec 2026 at 02:10: « tu mas dis brothers pour une case ,
// j'ai pris 2 screens le film ne marche pas »; « pareil pour : Le Message
// (1976) »; 02:30: « pour le choix quand je clique dessus et erreur a cause du
// fournisseur mettre un triangle »). « Lire » only showed the engine's guess
// (« ouvre-le dans VLC »). The `mort` portal has one place, every film
// answered 200 without a byte: « Lire » fails, the provider is asked at once,
// and the player says the provider sends nothing — without VLC or MPV. The
// ⚠ is gone since (Hugo, 18 Dec 2026 at 23:19 and 23:29,
// 3R-ENLEVER-NE-REPONDENT-PAS-F4): the film's page asks nothing before
// « Lire », and its card stays as the others after.
// ---------------------------------------------------------------------------

test.describe('Aurora: a film the provider sends nothing for (C425 B)', () => {
    test('« Lire » fails, the player says the provider sends nothing, and the card stays as the others', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(300_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        const grid = page.locator(
            'app-grid-list.category-content-grid--showcase'
        );
        const cards = grid.locator('mat-card');
        const banner = page.getByTestId('playback-diagnostic-banner');
        try {
            await page.setViewportSize({ width: 1600, height: 900 });
            await addXtreamPortal(page, {
                username: 'mort',
                password: 'mort',
            });
            await waitForXtreamWorkspaceReady(page);
            await page.getByTestId('bar-tab-movies').click();
            await expect(cards).toHaveCount(6, { timeout: 30_000 });

            await cards.first().click();
            await page.waitForURL(
                /\/workspace\/xtreams\/[^/]+\/vod\/[^/]+\/[^/]+$/
            );
            // The page itself asks nothing: one that asked would within 3 s
            // here (this provider answers at once).
            // eslint-disable-next-line playwright/no-wait-for-timeout
            await page.waitForTimeout(3_000);
            expect(await streamsAsked(request, 'mort')).toEqual([]);

            await page.locator('button.play-btn').first().click();
            await expect(banner).toBeVisible({ timeout: 60_000 });
            // The failure asks the provider, and the player says why, without
            // MPV or VLC.
            await expect(banner).toContainText(
                'Your provider is not sending this film right now',
                { timeout: 60_000 }
            );
            await expect(banner).toContainText('Nothing from your provider');
            const offers = await banner
                .locator('.web-player-diagnostic__player-card')
                .evaluateAll((cards) =>
                    cards.map((card) => card.getAttribute('data-test-id'))
                );
            await test.info().attach('offres', {
                body: JSON.stringify(offers),
                contentType: 'application/json',
            });
            expect(offers.filter((id) => /vlc|mpv/i.test(id ?? ''))).toEqual(
                []
            );
            await expect(banner.getByTestId('playback-codec-hint')).toHaveCount(
                0
            );
            await page.mouse.move(0, 0);
            await page.screenshot({
                path: test.info().outputPath('film-mort-lecteur.png'),
            });

            // Back on Films: its card is there, as the others.
            await page.goBack();
            await expect(cards).toHaveCount(6, { timeout: 30_000 });
            await expect(
                grid.locator('mat-card.grid-card--unavailable')
            ).toHaveCount(0);
            await page.screenshot({
                path: test.info().outputPath('film-mort-carte.png'),
            });
        } finally {
            await closeElectronApp(app);
        }
    });
});
