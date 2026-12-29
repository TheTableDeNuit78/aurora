import {
    closeElectronApp,
    defaultXtreamPassword,
    defaultXtreamUsername,
    expect,
    launchElectronApp,
    openSources,
    resetMockServers,
    restartElectronApp,
    test,
    xtreamMockServer,
} from './electron-test-fixtures';

// C188 b (Hugo, 29 Nov 2026 at 02:04: « Du coup, fais le B que tu avais
// choisi. »): since S2-6, « Comptes » is the open account's poster alone, and
// IPTVnator's « Clean up inactive sources… » sat on the list's header that
// went with it. With only accounts, it was nowhere. It comes back beside
// « Add an account », only when a source does not respond — which needs the
// sources checked on the poster, as IPTVnator's list checked them.
test.describe('« Comptes » with accounts only (C188 b)', () => {
    test('offers the clean up of an expired account beside « Add an account », and it opens IPTVnator’s dialog', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(120_000);
        await resetMockServers(request, ['xtream']);
        let app = await launchElectronApp(dataDir);
        try {
            await app.mainWindow.evaluate(
                async ({ serverUrl, username, password }) => {
                    const common = {
                        count: 0,
                        importDate: '2026-01-01',
                        lastUsage: '2026-01-01',
                        autoRefresh: false,
                        serverUrl,
                    };
                    // No M3U playlist: « Playlists M3U » has no list header.
                    await window.electron.dbUpsertAppPlaylist({
                        ...common,
                        _id: 'mine',
                        title: 'Mon abonnement',
                        username,
                        password,
                    });
                    await window.electron.dbUpsertAppPlaylist({
                        ...common,
                        _id: 'chalet',
                        title: 'Chalet',
                        username: 'expired',
                        password: 'expired',
                    });
                    // The same date gone by, but its provider accepts it.
                    await window.electron.dbUpsertAppPlaylist({
                        ...common,
                        _id: 'garage',
                        title: 'Garage',
                        username: 'overdue',
                        password: 'overdue',
                    });
                },
                {
                    serverUrl: xtreamMockServer,
                    username: defaultXtreamUsername,
                    password: defaultXtreamPassword,
                }
            );
            app = await restartElectronApp(app, dataDir);
            const page = app.mainWindow;
            await openSources(page);

            const poster = page.getByTestId('account-poster');
            await expect(poster.locator('.poster__name')).toHaveText(
                'Mon abonnement'
            );
            // The expired account, once checked, is the one to clean.
            const clean = page.getByTestId('account-clean');
            await expect(clean).toBeVisible({ timeout: 20_000 });
            await expect(clean).toHaveText(
                /^\s*Clean up inactive sources…\s*1\s*$/u
            );
            // In the row of « Add an account », right after it.
            const add = page.getByTestId('account-add');
            const [addBox, cleanBox] = await Promise.all([
                add.boundingBox(),
                clean.boundingBox(),
            ]);
            expect(addBox && cleanBox).toBeTruthy();
            if (addBox && cleanBox) {
                expect(cleanBox.x).toBeGreaterThan(addBox.x + addBox.width);
                expect(
                    Math.abs(
                        cleanBox.y +
                            cleanBox.height / 2 -
                            (addBox.y + addBox.height / 2)
                    )
                ).toBeLessThanOrEqual(4);
            }
            await test.info().attach('comptes', {
                body: await page.screenshot(),
                contentType: 'image/png',
            });

            await clean.click();
            const dialog = page.getByRole('dialog');
            await expect(
                dialog.getByRole('checkbox', { name: 'Chalet', exact: true })
            ).toBeChecked({ timeout: 20_000 });
            // IPTVnator's dialog lists only the inactive ones: the working
            // accounts are not offered at all.
            for (const name of ['Mon abonnement', 'Garage']) {
                await expect(
                    dialog.getByRole('checkbox', { name, exact: true })
                ).toHaveCount(0);
            }
            await page.keyboard.press('Escape');
            await expect(dialog).toHaveCount(0);
            // Nothing removed by opening it.
            expect(
                (await page.evaluate(() => window.electron.dbGetAppPlaylists()))
                    .map((p) => p._id)
                    .sort()
            ).toEqual(['chalet', 'garage', 'mine']);
        } finally {
            await closeElectronApp(app);
        }
    });
});
