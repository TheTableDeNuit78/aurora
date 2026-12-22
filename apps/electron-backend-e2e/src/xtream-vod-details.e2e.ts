import {
    addXtreamPortal,
    clickCategoryByNameExact,
    clickGridListCardByTitle,
    closeElectronApp,
    expect,
    goToDashboard,
    launchElectronApp,
    openSettings,
    openSettingsSection,
    resetMockServers,
    saveSettings,
    setSwitch,
    test,
    waitForXtreamWorkspaceReady,
    xtreamMockServer,
} from './electron-test-fixtures';
import { pressScrollKey } from './keyboard-scroll';
import {
    fetchXtreamVodFixture,
    getXtreamTitle,
    pickDistinctTitles,
} from './portal-mock-fixtures';

const emptyMetadataCredentials = {
    password: 'emptyvod',
    username: 'emptyvod',
};

test.describe('Xtream VOD Details', () => {
    test('keeps a sparse VOD playable inside the curated fallback', async ({
        dataDir,
        request,
    }) => {
        await resetMockServers(request, ['xtream']);
        const vodFixture = await fetchXtreamVodFixture(
            request,
            emptyMetadataCredentials
        );
        const [movieTitle] = pickDistinctTitles(
            vodFixture.items,
            getXtreamTitle
        );
        const movieItem = vodFixture.items.find(
            (item) => getXtreamTitle(item) === movieTitle
        );
        const streamId = Number(movieItem?.stream_id);
        const containerExtension = movieItem?.container_extension?.trim();
        if (
            !Number.isInteger(streamId) ||
            streamId <= 0 ||
            !containerExtension
        ) {
            throw new Error(
                'Xtream VOD fixture returned an invalid playback source.'
            );
        }
        const expectedMovieUrl =
            `${xtreamMockServer}/movie/` +
            `${emptyMetadataCredentials.username}/` +
            `${emptyMetadataCredentials.password}/` +
            `${streamId}.${containerExtension}`;
        const app = await launchElectronApp(dataDir);

        try {
            await addXtreamPortal(app.mainWindow, {
                ...emptyMetadataCredentials,
                name: 'Xtream Empty Metadata',
            });
            await waitForXtreamWorkspaceReady(app.mainWindow);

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
            await expect(
                app.mainWindow.locator('app-content-hero')
            ).toContainText(movieTitle);
            // 4.3: the old sheet's one dim line (common.tsx:45-63), and no
            // « Portal metadata unavailable » chip beside the title any more.
            await expect(
                app.mainWindow.locator(
                    '[data-testid="xtream-vod-fallback-status"]'
                )
            ).toHaveCount(0);
            await expect(
                app.mainWindow.locator('[data-testid="xtream-vod-fallback"]')
            ).toContainText(
                "Your provider didn't send this movie's details: what you see comes from its list."
            );

            const playButton = app.mainWindow
                .locator('button.play-btn')
                .first();
            await expect(playButton).toBeVisible();
            await expect(
                app.mainWindow
                    .locator('[data-testid="vod-favorite-toggle"]')
                    .first()
            ).toBeVisible();
            // « Télécharger » is a text button, as on the old sheet.
            await expect(
                app.mainWindow
                    .locator('[data-testid="vod-download-start"]')
                    .first()
            ).toContainText('Download');
            // The old Aurora's sheet (fiche-film.md « La rangée des
            // boutons »): every button of the row is a `.btn` rectangle of
            // radius 9 — September's Serie.html pills are out of date.
            await expect(playButton).toHaveCSS('border-top-left-radius', '9px');
            for (const testId of [
                'vod-favorite-toggle',
                'vod-download-start',
                'vod-more-menu',
            ]) {
                await expect(
                    app.mainWindow.locator(`[data-testid="${testId}"]`).first()
                ).toHaveCSS('border-top-left-radius', '9px');
            }

            const movieResponsePromise = app.mainWindow.waitForResponse(
                (response) =>
                    response.url() === expectedMovieUrl &&
                    response.request().method() === 'GET',
                { timeout: 20_000 }
            );
            await playButton.click();

            const movieResponse = await movieResponsePromise;
            expect(movieResponse.status()).toBe(302);
            await expect(
                app.mainWindow.locator('app-portal-detail-shell')
            ).toHaveClass(/shell-host--watch/);
            await expect(
                app.mainWindow
                    .locator('app-portal-inline-player app-web-player-view')
                    .first()
            ).toBeVisible({ timeout: 20_000 });
            await expect(
                app.mainWindow.locator(
                    'app-portal-inline-player .player-shell__title'
                )
            ).toContainText(movieTitle);

            const page = app.mainWindow;
            const player = page.locator('app-portal-inline-player');
            const header = player.locator('.player-shell__header');
            const copy = player.getByRole('button', {
                name: 'Copy Stream URL',
            });
            const close = player.getByRole('button', { name: 'Close player' });
            // Exercise the real button without overwriting the host clipboard.
            await page.evaluate(() => {
                document.execCommand = () => true;
            });
            await player
                .locator('.player-shell')
                .hover({ position: { x: 8, y: 8 } });
            await copy.click();
            await expect(copy).toBeFocused();
            await expect(header).toHaveCSS('opacity', '0');

            await page.keyboard.press('Tab');
            await expect(close).toBeFocused();
            await expect(header).toHaveCSS('opacity', '1');
        } finally {
            await closeElectronApp(app);
        }
    });

    // A real panel answers `info: []` for its newest films (17 Nov 2026):
    // with TMDB on, the catalog title still finds the film and the sheet
    // fills instead of staying on the fallback above.
    test('fills a sheetless VOD from TMDB by its catalog title', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(120_000);
        await resetMockServers(request, ['xtream']);
        const vodFixture = await fetchXtreamVodFixture(
            request,
            emptyMetadataCredentials
        );
        const [movieTitle] = pickDistinctTitles(
            vodFixture.items,
            getXtreamTitle
        );
        const detailsResponse = await request.get(
            `${xtreamMockServer}/player_api.php`,
            {
                params: {
                    ...emptyMetadataCredentials,
                    action: 'get_vod_info',
                    vod_id: String(
                        vodFixture.items.find(
                            (item) => getXtreamTitle(item) === movieTitle
                        )?.stream_id
                    ),
                },
            }
        );
        // The provider really sends no sheet for this film.
        expect((await detailsResponse.json()).info).toEqual([]);
        const year = movieTitle.match(/\b(19|20)\d{2}\b/)?.[0] ?? '2020';
        const tmdbPlot = 'Synthetic TMDB plot for a sheetless movie.';
        const searched: string[] = [];
        const app = await launchElectronApp(dataDir);

        try {
            const page = app.mainWindow;
            await page.route('https://api.themoviedb.org/**', (route) => {
                const url = new URL(route.request().url());
                if (url.pathname.includes('/search/')) {
                    searched.push(url.searchParams.get('query') ?? '');
                    return route.fulfill({
                        json: {
                            results: [
                                {
                                    id: 900301,
                                    title: movieTitle,
                                    original_title: movieTitle,
                                    release_date: `${year}-01-01`,
                                },
                            ],
                        },
                    });
                }
                return route.fulfill({
                    json: {
                        id: 900301,
                        title: movieTitle,
                        original_title: movieTitle,
                        release_date: `${year}-01-01`,
                        overview: tmdbPlot,
                        credits: { cast: [], crew: [] },
                    },
                });
            });
            await openSettings(page);
            await openSettingsSection(page, 'tmdb');
            await setSwitch(
                page.getByTestId('tmdb-enabled').getByRole('switch'),
                true
            );
            await page.getByTestId('tmdb-api-key').fill('fictional-e2e-key');
            await saveSettings(page);
            await goToDashboard(page);
            await addXtreamPortal(page, {
                ...emptyMetadataCredentials,
                name: 'Xtream Sheetless TMDB',
            });
            await waitForXtreamWorkspaceReady(page);
            await page
                .getByRole('link', { name: 'Movies', exact: true })
                .click();
            await clickCategoryByNameExact(page, vodFixture.categoryName);
            await clickGridListCardByTitle(page, movieTitle);
            await page.waitForURL(
                /\/workspace\/xtreams\/[^/]+\/vod\/[^/]+\/[^/]+$/
            );

            const hero = page.locator('app-content-hero');
            await expect(hero).toContainText(tmdbPlot, { timeout: 20_000 });
            await expect(hero).toContainText(movieTitle);
            await expect(
                page.locator('[data-testid="xtream-vod-fallback-status"]')
            ).toHaveCount(0);
            await expect(
                page.locator('[data-testid="xtream-vod-fallback"]')
            ).toHaveCount(0);
            expect(searched.length).toBeGreaterThan(0);
            await expect(page.locator('button.play-btn').first()).toBeVisible();
        } finally {
            await closeElectronApp(app);
        }
    });
});

for (const theme of ['light', 'dark']) {
    test(`detail action tooltips preserve one-press Escape (${theme})`, async ({
        dataDir,
        request,
    }) => {
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        try {
            const page = app.mainWindow;
            await addXtreamPortal(page);
            await waitForXtreamWorkspaceReady(page);
            await page
                .getByRole('link', { name: 'Movies', exact: true })
                .click();
            await page.evaluate(
                (dark) => document.body.classList.toggle('dark-theme', dark),
                theme === 'dark'
            );
            // The icon buttons of the row carry a tooltip; « Télécharger »
            // spells itself out now, as on the old sheet, and has none.
            for (const action of [
                'vod-favorite-toggle',
                'vod-watched-toggle',
            ]) {
                await page.locator('app-grid-list mat-card').first().click();
                const shell = page.locator('app-portal-detail-shell');
                await expect(
                    shell.getByRole('heading', { level: 1 })
                ).toBeVisible();
                const button = shell.locator(`[data-testid="${action}"]`);
                await button.focus();
                await button.hover();
                await expect(
                    page.locator('.mat-mdc-tooltip-show')
                ).toBeVisible();
                await page.keyboard.press('Escape');
                await expect(shell).toHaveCount(0);
            }
        } finally {
            await closeElectronApp(app);
        }
    });

    test(`supports keyboard and mouse scrolling in portal details (${theme})`, async ({
        dataDir,
        request,
    }) => {
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        try {
            const page = app.mainWindow;
            await page.setViewportSize({ width: 1200, height: 540 });
            await addXtreamPortal(page);
            await waitForXtreamWorkspaceReady(page);
            for (const section of ['Movies', 'Series']) {
                await page
                    .getByRole('link', { name: section, exact: true })
                    .click();
                await page.locator('app-grid-list mat-card').first().click();
                const shell = page.locator('app-portal-detail-shell');
                await expect(shell).toBeFocused();
                await page.evaluate(
                    (dark) =>
                        document.body.classList.toggle('dark-theme', dark),
                    theme === 'dark'
                );
                await expect
                    .poll(() =>
                        shell.evaluate(
                            (el) => el.scrollHeight - el.clientHeight
                        )
                    )
                    .toBeGreaterThan(0);
                expect(
                    await shell.evaluate(
                        (el) => getComputedStyle(el).scrollbarWidth
                    )
                ).not.toBe('none');
                await pressScrollKey(page, shell, 'PageDown');
                expect(
                    await shell.evaluate((el) => el.scrollTop)
                ).toBeGreaterThan(0);
                await pressScrollKey(page, shell, 'Home');
                expect(await shell.evaluate((el) => el.scrollTop)).toBe(0);
                const box = (await shell.boundingBox())!;
                await page.mouse.move(
                    box.x + box.width / 2,
                    box.y + box.height / 2
                );
                await page.mouse.wheel(0, 300);
                await expect
                    .poll(() => shell.evaluate((el) => el.scrollTop))
                    .toBeGreaterThan(0);
                // Back lives in the header, which never scrolls away.
                const back = page.getByTestId('workspace-header-back');
                await expect(back).toBeInViewport();
                await back.focus();
                await page.keyboard.press('Enter');
                await expect(shell).toHaveCount(0);
            }
        } finally {
            await closeElectronApp(app);
        }
    });
}
