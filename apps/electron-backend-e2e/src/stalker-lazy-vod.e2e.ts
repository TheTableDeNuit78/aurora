import type { Page } from '@playwright/test';
import { goBackFromDetail } from './dashboard-e2e-flows';
import {
    addStalkerPortal,
    closeElectronApp,
    expect,
    fillWorkspaceSearch,
    launchElectronApp,
    restartElectronApp,
    openGlobalFavorites,
    openGlobalRecent,
    openSources,
    switchUnifiedCollectionContent,
    switchUnifiedCollectionScope,
    stalkerMockServer,
    test,
} from './electron-test-fixtures';

const mac = '00:1A:79:18:44:01';

/** The episode at `url` is the one loaded, and ready to play. */
async function expectEpisodeLoaded(page: Page, url: string): Promise<void> {
    await expect
        .poll(() =>
            page.locator('video').evaluateAll((videos) =>
                videos.map((video) => ({
                    src: (video as HTMLVideoElement).currentSrc,
                    ready: (video as HTMLVideoElement).readyState,
                }))
            )
        )
        .toContainEqual({ src: url, ready: 4 });
}

/** Leaves a playing sheet for its list, no player left behind. */
async function leavePlayingSheet(page: Page): Promise<void> {
    await goBackFromDetail(page);
    await expect(page.locator('.episode-item')).toHaveCount(0);
    await expect(page.locator('video')).toHaveCount(0);
}

test('@stalker @electron regression #1844: complete season and episode pages via portal.php and stalker_portal/server/load.php', async ({
    dataDir,
}) => {
    test.setTimeout(120_000);
    const app = await launchElectronApp(dataDir);
    const page = app.mainWindow;
    try {
        for (const [index, endpoint] of [
            'portal.php',
            'stalker_portal/server/load.php',
        ].entries()) {
            await test.step(endpoint, async () => {
                if (index > 0) {
                    // Both portals serve the same episode address: the first
                    // one's player gone, only the second can load it.
                    await leavePlayingSheet(page);
                    await openSources(page);
                }
                await addStalkerPortal(page, {
                    macAddress: '00:1A:79:18:44:02',
                    name: `Paginated lazy VOD ${index + 1}`,
                    portalUrl: `${stalkerMockServer}/${endpoint}`,
                });
                await page
                    .getByRole('button', {
                        name: 'Fixture Paginated',
                        exact: true,
                    })
                    .click();
                const episodes = page.locator('.episode-item');
                await expect(episodes).toHaveCount(58);
                await expect(episodes.first()).toContainText('Episode 1');
                await expect(episodes.last()).toContainText('Episode 58');
                await page.locator('.season-tabs__dropdown').click();
                await page
                    .locator('.season-tabs__menu-item')
                    .filter({ hasText: 'Season 20' })
                    .click();
                // Both seasons have 58 episodes: these are the chosen one's
                // once the menu says its name. Then by its rank: the rows come
                // a few an image, the last one there would be any of them.
                await expect(
                    page.locator('.season-tabs__dropdown')
                ).toContainText('Season 20');
                await expect(episodes).toHaveCount(58);
                await episodes.nth(57).click();
                await expectEpisodeLoaded(
                    page,
                    `${stalkerMockServer}/stream/issue1844/30-320/58.mp4`
                );
            });
        }
    } finally {
        await closeElectronApp(app);
    }
});

test('@stalker @electron regression #1844: Fixture Alpha and Fixture Beta each play their own episode files', async ({
    dataDir,
    request,
}, testInfo) => {
    test.setTimeout(120_000);
    const shows = [
        ['Fixture Alpha', '10', '11'],
        ['Fixture Beta', '20', '21'],
    ] as const;
    const app = await launchElectronApp(dataDir);
    const page = app.mainWindow;
    const mediaRequests: string[] = [];
    page.on('request', (req) => {
        if (req.url().includes('/stream/issue1844/'))
            mediaRequests.push(req.url());
    });
    const card = (title: string) =>
        page.getByRole('button', { name: title, exact: true });
    try {
        // A correct protocol traversal resolves the selected show's files.
        for (const [, movie, season] of shows) {
            const query = new URLSearchParams({
                action: 'get_ordered_list',
                type: 'vod',
                movie_id: movie,
                season_id: season,
                episode_id: movie === '10' ? '101' : '201',
            });
            const files = await request.get(
                `${stalkerMockServer}/portal.php?${query}`,
                { headers: { Cookie: `mac=${mac}` } }
            );
            const file = (await files.json()).js.data[0];
            const link = await request.get(
                `${stalkerMockServer}/portal.php?${new URLSearchParams({ action: 'create_link', type: 'vod', cmd: file.cmd, series: '1' })}`,
                { headers: { Cookie: `mac=${mac}` } }
            );
            expect((await link.json()).js.cmd).toBe(
                `${stalkerMockServer}/stream/issue1844/${movie}/1.mp4`
            );
        }

        await addStalkerPortal(page, {
            macAddress: mac,
            name: 'Issue 1844 local fixture',
        });
        for (const [index, [title, movie]] of shows.entries()) {
            await test.step(title, async () => {
                if (index > 0) {
                    // Back to the list, the show before no longer searched:
                    // this one starts from the whole list, as it did.
                    await leavePlayingSheet(page);
                    await fillWorkspaceSearch(page, '');
                }
                for (const [listed] of shows) {
                    await expect(card(listed)).toBeVisible({ timeout: 20000 });
                }
                // Dedicated portal search is another independent entry point:
                // the bar's Enter opens it (C217 a, Hugo, 29 Nov 2026 at
                // 23:20), its door since « Recherche avancée » left « ⋯ »
                // with R3.
                await fillWorkspaceSearch(page, '', { submit: true });
                await expect(page).toHaveURL(
                    /\/workspace\/stalker\/[^/]+\/search(\?|$)/
                );
                // Nothing typed yet: our page « Avant même de taper ».
                await expect(
                    page
                        .locator('app-search-before-typing')
                        .getByTestId('search-door-movies')
                ).toBeVisible();
                await fillWorkspaceSearch(page, title);
                await expect(card(title)).toBeVisible();
                await page
                    .getByRole('link', { name: 'Movies', exact: true })
                    .click();
                // Wildcard category search, then the explicit category:
                // separate from playback.
                await fillWorkspaceSearch(page, title);
                await expect(card(title)).toBeVisible();
                await fillWorkspaceSearch(page, '');
                await page
                    .locator('.category-item')
                    .filter({ hasText: 'Fixture shows' })
                    .click();
                await fillWorkspaceSearch(page, title);
                await card(title).click();
                const episodes = page.locator('.episode-item');
                await expect(episodes).toHaveCount(2, { timeout: 20000 });
                for (let episode = 1; episode <= 2; episode++) {
                    await episodes.nth(episode - 1).click();
                    const expectedUrl = `${stalkerMockServer}/stream/issue1844/${movie}/${episode}.mp4`;
                    await expect
                        .poll(() => mediaRequests.includes(expectedUrl))
                        .toBe(true);
                    await expectEpisodeLoaded(page, expectedUrl);
                    await testInfo.attach(`${title}-episode-${episode}`, {
                        body: JSON.stringify({
                            selected: `${movie}/${episode}`,
                            loaded: expectedUrl,
                        }),
                        contentType: 'application/json',
                    });
                }
                await page.screenshot({
                    path: testInfo.outputPath(`correct-episode-${movie}.png`),
                });
            });
        }
    } finally {
        await closeElectronApp(app);
    }
});

test('@stalker @persistence @electron regression #1844: old recentlyViewed and favorites snapshots play correct files after restart', async ({
    dataDir,
}) => {
    test.setTimeout(120_000);
    const app = await launchElectronApp(dataDir);
    try {
        await addStalkerPortal(app.mainWindow, {
            macAddress: mac,
            name: 'Old lazy VOD source',
        });
        // Closing the add dialog precedes the router navigation on slower hosts.
        await app.mainWindow.waitForURL(/\/workspace\/stalker\/[^/]+\//);
        const playlistId = /\/stalker\/([^/]+)/.exec(
            new URL(app.mainWindow.url()).pathname
        )?.[1];
        if (!playlistId) throw new Error('Fixture playlist route missing');
        const saved = {
            id: '10',
            name: 'Fixture Alpha',
            title: 'Fixture Alpha',
            category_id: '2001',
            is_series: 1,
            has_files: 1,
            // Old recent rows can contain the wrong synthesized episode command.
            cmd: '/media/file_101.mpg',
            added_at: 1720000000000,
        };
        await app.mainWindow.evaluate(
            async ({ id, saved }) => {
                const row = await window.electron.dbGetAppPlaylist(id);
                if (!row) throw new Error('Fixture playlist missing');
                const result = await window.electron.dbUpsertAppPlaylist({
                    ...row,
                    favorites: [saved],
                    recentlyViewed: [saved],
                });
                if (!result.success)
                    throw new Error('Unable to save old snapshots');
            },
            { id: playlistId, saved }
        );
        const restarted = await restartElectronApp(app, dataDir);
        app.electronApp = restarted.electronApp;
        app.mainWindow = restarted.mainWindow;
        const page = app.mainWindow;
        const stored = (collection: 'favorites' | 'recentlyViewed') =>
            page.evaluate(
                async ({ id, collection }) =>
                    (await window.electron.dbGetAppPlaylist(id))?.[collection],
                { id: playlistId, collection }
            );
        // Startup must not require or rewrite the old saved entries.
        await expect.poll(() => stored('recentlyViewed')).toEqual([saved]);
        await expect.poll(() => stored('favorites')).toEqual([saved]);

        // The history first: playing writes its row again, never the
        // favourite's, which is still the old one when its turn comes.
        await openGlobalRecent(page);
        await switchUnifiedCollectionScope(page, 'All playlists');
        // The history opens on « Tout », the old app's rows (T16): its
        // « Séries » pill gives IPTVnator's card back.
        await switchUnifiedCollectionContent(page, 'Series');
        const card = page.getByRole('button', {
            name: 'Fixture Alpha',
            exact: true,
        });
        const episodes = page.locator('.episode-item');
        await card.click();
        await expect(episodes).toHaveCount(2);
        await episodes.first().click();
        await expectEpisodeLoaded(
            page,
            `${stalkerMockServer}/stream/issue1844/10/1.mp4`
        );

        await leavePlayingSheet(page);
        await expect.poll(() => stored('favorites')).toEqual([saved]);
        await openGlobalFavorites(page);
        await switchUnifiedCollectionScope(page, 'All playlists');
        await card.click();
        await expect(episodes).toHaveCount(2);
        // The second episode, never played yet: the first one's 4 s clip may
        // have ended, and would open again at its end.
        await episodes.last().click();
        await expectEpisodeLoaded(
            page,
            `${stalkerMockServer}/stream/issue1844/10/2.mp4`
        );
    } finally {
        await closeElectronApp(app);
    }
});
