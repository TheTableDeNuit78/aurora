import type { Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    goToDashboard,
    importM3uPlaylistFromNativeDialog,
    launchElectronApp,
    openSources,
    resetMockServers,
    test,
    waitForM3uCatalog,
    waitForXtreamCatalog,
    writeTemporaryM3uFile,
} from './electron-test-fixtures';
import { toggleFavoriteForChannel } from './dashboard-e2e-flows';
import {
    expectRendererReloadedOnRoute,
    reloadFromMainProcess,
} from './renderer-reload.support';

/**
 * 3B-SUPPR-COMPTE-BLOQUE (Hugo, 3 Dec 2026 at 19:25: « quand je fais sup le
 * compte sur aurora je peux entre voir des films ect mais apres je peux
 * plus genre en mode c'est pas instant quand je sup mon compte je peux aller
 * nul part a part je dois reste sur le truc de bienvenue »).
 *
 * « Supprimer » takes the account out of the app at once — the bar's Movies,
 * Series and Live TV, the home page — while Undo is still offered and before
 * its catalog is deleted; Undo brings it all back. Once deleted, a position
 * that arrives late (a title still playing, the phone) no longer brings it
 * back as a nameless « Imported Playlist » whose catalog imports again.
 */
const accountName = 'Delete Instant Xtream';

async function accountIds(page: Page): Promise<string[]> {
    return page.evaluate(async () =>
        ((await window.electron?.dbGetAppPlaylistMetas?.()) ?? []).map(
            (entry) => entry._id
        )
    );
}

test('deleting the only account empties the app at once, and nothing brings it back', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(150000);
    await resetMockServers(request, ['xtream']);
    const app = await launchElectronApp(dataDir);
    try {
        const page = app.mainWindow;
        await addXtreamPortal(page, { name: accountName });
        await waitForXtreamCatalog(page);
        const bar = page.locator('nav.rail-scroller');
        const movies = bar.getByRole('link', { name: 'Movies', exact: true });
        await expect(movies).toBeVisible({ timeout: 20000 });
        const [playlistId] = await accountIds(page);
        expect(playlistId).toBeTruthy();

        // Undo: gone from the bar at once, back as it was.
        await openSources(page);
        const poster = page.getByTestId('account-poster');
        await expect(poster.locator('.poster__name')).toHaveText(accountName, {
            timeout: 20000,
        });
        await poster.getByTestId('account-delete').click();
        await expect(movies).toHaveCount(0, { timeout: 3000 });
        // Instant: the account is still there, Undo is offered.
        expect(await accountIds(page)).toEqual([playlistId]);
        await page.locator('.source-removal-toast__undo').click();
        await expect(movies).toBeVisible({ timeout: 5000 });
        await expect(poster.locator('.poster__name')).toHaveText(accountName);

        // Deleted: the bar and the home page are empty before the catalog
        // is gone.
        await poster.getByTestId('account-delete').click();
        await expect(movies).toHaveCount(0, { timeout: 3000 });
        await goToDashboard(page);
        await expect(
            page.locator('app-empty-state .welcome-dashboard')
        ).toBeVisible({ timeout: 3000 });
        await expect
            .poll(() => accountIds(page), { timeout: 60000 })
            .toEqual([]);

        // A position that arrives late writes nothing and creates nothing.
        const late = await page.evaluate(
            (id) =>
                window.electron.dbSavePlaybackPosition(id, {
                    contentXtreamId: 1,
                    contentType: 'vod',
                    positionSeconds: 30,
                    durationSeconds: 600,
                }),
            playlistId
        );
        expect(late).toEqual({ success: false });
        expect(await accountIds(page)).toEqual([]);

        // After a reload too: no source came back, the home page stays empty
        // and the bar has no account tab. A packaged renderer reloads on its
        // routed file:// URL through the main process (renderer-reload.e2e).
        await reloadFromMainProcess(app);
        await expectRendererReloadedOnRoute(page, /\/workspace\/dashboard/);
        await expect(
            page.locator('app-empty-state .welcome-dashboard')
        ).toBeVisible({ timeout: 20000 });
        await expect(movies).toHaveCount(0);
        expect(await accountIds(page)).toEqual([]);
    } finally {
        await closeElectronApp(app);
    }
});

/** The card titles of the home page's rails. */
async function railTitles(page: Page): Promise<string[]> {
    return (await page.locator('.rail__card-title').allTextContents())
        .map((title) => title.trim())
        .filter(Boolean);
}

/**
 * 3B-SUPPR-COMPTE-RAILS (Hugo, 3 Dec 2026 at 21:36: « fait le truc pas
 * fait »): with two accounts, the home page kept the deleted one's titles —
 * its history, its favorites, its newest films — while it was being deleted,
 * and after, as long as the page stayed open.
 */
test('deleting one account of two takes its titles off the home page at once, and for good', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(180000);
    await resetMockServers(request, ['xtream']);
    const deletedName = 'Delete Rails Xtream';
    const keptChannel = 'Rails Kept Channel';
    const m3uPath = writeTemporaryM3uFile(dataDir, 'delete-rails-kept.m3u', [
        {
            groupTitle: 'News',
            name: keptChannel,
            url: 'https://streams.example.test/delete-rails-kept.m3u8',
        },
    ]);
    const app = await launchElectronApp(dataDir);
    try {
        const page = app.mainWindow;
        await importM3uPlaylistFromNativeDialog(app, m3uPath);
        await waitForM3uCatalog(page);
        // The other account's title on the home page: a favourite channel.
        await toggleFavoriteForChannel(page, keptChannel);
        const keptCard = page
            .getByTestId('dashboard-live-favorites-rail')
            .locator('.rail__channel-name', { hasText: keptChannel });
        await addXtreamPortal(page, { name: deletedName });
        await waitForXtreamCatalog(page);

        // A film of the account watched and favorited, as the user does.
        const film = await page.evaluate(async (title) => {
            const account = (
                (await window.electron?.dbGetAppPlaylistMetas?.()) ?? []
            ).find((entry) => entry.title === title);
            if (!account) throw new Error(`No account named ${title}`);
            const row = (
                await window.electron.dbGetContent(account._id, 'movie')
            )[0];
            if (!row) throw new Error('No film in the catalogue');
            await window.electron.dbAddRecentItem(row.id, account._id);
            await window.electron.dbAddFavorite(row.id, account._id);
            return { playlistId: account._id, title: row.title };
        }, deletedName);

        await openSources(page);
        await goToDashboard(page);
        await expect
            .poll(() => railTitles(page), { timeout: 30000 })
            .toContain(film.title);
        // Every title but the kept playlist's channel is the account's.
        const itsTitles = (await railTitles(page)).filter(
            (title) => title !== keptChannel
        );
        expect(itsTitles.length).toBeGreaterThan(1);
        await expect(keptCard).toHaveCount(1, { timeout: 20000 });
        const shownOfIt = async (): Promise<string[]> => {
            const shown = new Set(await railTitles(page));
            return itsTitles.filter((title) => shown.has(title));
        };

        // « Supprimer » then « Annuler »: the home page as it was.
        await openSources(page);
        const poster = page.getByTestId('account-poster').filter({
            has: page.locator('.poster__name', { hasText: deletedName }),
        });
        await expect(poster).toHaveCount(1, { timeout: 20000 });
        await poster.getByTestId('account-delete').click();
        await page.locator('.source-removal-toast__undo').click();
        await goToDashboard(page);
        await expect.poll(shownOfIt, { timeout: 20000 }).toEqual(itsTitles);

        // « Supprimer »: its titles leave at once, while Undo is offered.
        await openSources(page);
        await poster.getByTestId('account-delete').click();
        await goToDashboard(page);
        await expect.poll(shownOfIt, { timeout: 3000 }).toEqual([]);
        await expect(
            page.locator('app-empty-state .welcome-dashboard')
        ).toHaveCount(0);
        await expect(keptCard).toHaveCount(1);

        // Deleted, the page left open: none comes back.
        await expect
            .poll(() => accountIds(page), { timeout: 60000 })
            .not.toContain(film.playlistId);
        await page.waitForTimeout(2000);
        expect(await shownOfIt()).toEqual([]);
        await expect(keptCard).toHaveCount(1);

        // Another visit: still none; the other playlist stays.
        await openSources(page);
        await goToDashboard(page);
        await page.waitForTimeout(2000);
        expect(await shownOfIt()).toEqual([]);
        await expect(keptCard).toHaveCount(1);
        expect(await accountIds(page)).toHaveLength(1);
    } finally {
        await closeElectronApp(app);
    }
});
