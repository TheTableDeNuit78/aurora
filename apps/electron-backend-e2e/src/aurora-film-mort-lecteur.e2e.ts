import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';

// ---------------------------------------------------------------------------
// C425 B (Hugo, 9 Dec 2026 at 02:10: « tu mas dis brothers pour une case ,
// j'ai pris 2 screens le film ne marche pas »; « pareil pour : Le Message
// (1976) »; 02:30: « pour le choix quand je clique dessus et erreur a cause du
// fournisseur mettre un triangle »). Hugo's plan has one place: a film page
// never probes there (its probe would take the player's place), so Brothers
// was never marked, and « Lire » only showed the engine's guess (« ouvre-le
// dans VLC »). The `mort` portal is that plan, every film answered 200
// without a byte: « Lire » fails, the provider is asked at once, the player
// says the provider sends nothing — without VLC or MPV — and the film's card
// fades with the ⚠ button's count, back on Films.
// ---------------------------------------------------------------------------

/** How many titles the app has listed as muted, all accounts together. */
const mutedListed = () =>
    Object.keys(localStorage)
        .filter((key) => key.startsWith('aurora-muted-titles-'))
        .map(
            (key) =>
                (JSON.parse(localStorage.getItem(key) ?? '[]') as unknown[])
                    .length
        )
        .reduce((sum, length) => sum + length, 0);

test.describe('Aurora: a film the provider sends nothing for (C425 B)', () => {
    test('« Lire » fails, the player says the provider sends nothing, and the card gets its ⚠', async ({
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
        const faded = grid.locator('mat-card.grid-card--muted');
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
            await expect(faded).toHaveCount(0);

            await cards.first().click();
            await page.waitForURL(
                /\/workspace\/xtreams\/[^/]+\/vod\/[^/]+\/[^/]+$/
            );
            // One place: the page itself asks nothing — a page that asked
            // would list it within 3 s here (this provider answers at once),
            // and the ⚠ below would not prove the failure's own ask.
            // eslint-disable-next-line playwright/no-wait-for-timeout
            await page.waitForTimeout(3_000);
            expect(await page.evaluate(mutedListed)).toBe(0);

            await page.locator('button.play-btn').first().click();
            await expect(banner).toBeVisible({ timeout: 60_000 });
            // The failure asks the provider: the film is listed…
            await expect
                .poll(() => page.evaluate(mutedListed), { timeout: 60_000 })
                .toBe(1);
            // …and the player says why, without MPV or VLC.
            await expect(banner).toContainText(
                'Your provider is not sending this film right now'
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

            // Back on Films: its card fades, the ⚠ button counts it.
            await page.goBack();
            await expect(cards).toHaveCount(6, { timeout: 30_000 });
            await expect(faded).toHaveCount(1);
            await expect(page.getByTestId('catalog-hide-muted')).toContainText(
                '(1)'
            );
            await page.screenshot({
                path: test.info().outputPath('film-mort-carte.png'),
            });
        } finally {
            await closeElectronApp(app);
        }
    });
});
