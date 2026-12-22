import type { Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    resetMockServers,
    test,
    waitForDbOperationEvent,
    waitForXtreamCatalog,
} from './electron-test-fixtures';
import { openBarTab } from './workspace-bar.helpers';

/**
 * NV-C184-preparer (C184, Hugo, 28 Nov 2026): « Arrêter la suppression » keeps
 * the account. Stopped while its content is being deleted, the account keeps
 * only part of its catalogue (`playlist.operations.ts`, the content goes in
 * category groups, each committed): the poster says so, and Préparer brings
 * the whole catalogue back.
 *
 * C184 (3B): what the user made in the account goes last, after the content
 * and the categories. A favorite and a playback position posed before the
 * delete are still there after the stop, and after Préparer the favorite is
 * tied to its title again and shows on the Favorites page.
 */
const portalName = 'Stress Xtream Portal';
// The stress catalogue is 1,920 rows per type; with 100 rows per commit and
// 20 ms between batches, the content takes long enough to delete that a stop
// lands in the middle of it (as in xtream-responsiveness.e2e.ts).
const slowDeletion = {
    IPTVNATOR_DB_WORKER_BATCH_DELAY_MS: '20',
    IPTVNATOR_DB_WORKER_ROWS_PER_TRANSACTION: '100',
};

interface PosedUserData {
    readonly playlistId: string;
    readonly xtreamId: number;
}

/** A film of the account watched, half-seen and favorited, as the user does. */
async function poseUserData(page: Page): Promise<PosedUserData> {
    return page.evaluate(async (title) => {
        const account = (
            (await window.electron?.dbGetAppPlaylistMetas?.()) ?? []
        ).find((entry) => entry.title === title);
        if (!account) throw new Error(`No account named ${title}`);
        const playlistId = account._id;
        const film = (
            await window.electron.dbGetContent(playlistId, 'movie')
        )[0];
        if (!film) throw new Error('No film in the stress catalogue');
        await window.electron.dbAddRecentItem(film.id, playlistId);
        await window.electron.dbSavePlaybackPosition(playlistId, {
            contentXtreamId: film.xtream_id,
            contentType: 'vod',
            positionSeconds: 1200,
            durationSeconds: 7200,
        });
        await window.electron.dbAddFavorite(film.id, playlistId);
        return { playlistId, xtreamId: film.xtream_id };
    }, portalName);
}

/** The posed favorite (tied to its title or not) and position, read back. */
async function readUserData(page: Page, posed: PosedUserData) {
    return page.evaluate(async ({ playlistId, xtreamId }) => {
        const [favorites, position, recent] = await Promise.all([
            window.electron.dbGetFavorites(playlistId),
            window.electron.dbGetPlaybackPosition(playlistId, xtreamId, 'vod'),
            window.electron.dbGetRecentItems(playlistId, { all: true }),
        ]);
        const favorite = favorites.find((row) => row.xtream_id === xtreamId);
        return {
            favorite: favorite ? { linked: favorite.id !== null } : null,
            positionSeconds: position?.positionSeconds ?? null,
            watched: recent.some((row) => row.xtream_id === xtreamId),
        };
    }, posed);
}

test('a delete stopped mid-content keeps part of the catalogue, and Préparer brings it all back', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(180000);
    await resetMockServers(request, ['xtream']);
    const app = await launchElectronApp(dataDir, { env: slowDeletion });
    try {
        const page = app.mainWindow;
        await addXtreamPortal(page, {
            name: portalName,
            password: 'stress',
            username: 'stress',
        });
        await waitForXtreamCatalog(page);
        await openBarTab(page, 'Sources');
        await page.waitForURL(/\/workspace\/sources$/);

        const poster = page.getByTestId('account-poster');
        await expect(poster.locator('.poster__name')).toHaveText(portalName, {
            timeout: 20000,
        });
        const catalogue = poster.getByTestId('account-catalogue');
        // « … » while it counts, then the three counts.
        await expect(catalogue).toContainText(/\d/, { timeout: 20000 });
        const whole = ((await catalogue.textContent()) ?? '').trim();

        const posed = await poseUserData(page);
        expect(await readUserData(page, posed)).toEqual({
            favorite: { linked: true },
            positionSeconds: 1200,
            watched: true,
        });

        await poster.getByTestId('account-delete').click();
        const started = await waitForDbOperationEvent(page, {
            operation: 'delete-playlist',
            status: 'started',
            timeoutMs: 20000,
        });
        await waitForDbOperationEvent(page, {
            operation: 'delete-playlist',
            operationId: started.operationId,
            predicate: (event) =>
                event.status === 'progress' &&
                event.phase === 'deleting-content' &&
                (event.current ?? 0) > 0,
            timeoutMs: 30000,
        });
        await poster.getByTestId('account-stop-delete').click();
        await waitForDbOperationEvent(page, {
            operation: 'delete-playlist',
            operationId: started.operationId,
            status: 'cancelled',
            timeoutMs: 30000,
        });

        // The account stays, free again, with part of its catalogue.
        await expect(poster.locator('.poster__name')).toHaveText(portalName);
        await expect(poster.getByTestId('account-busy')).toHaveCount(0, {
            timeout: 20000,
        });
        await expect(catalogue).toContainText(/\d/, { timeout: 20000 });
        await expect(catalogue).not.toHaveText(whole, { timeout: 20000 });
        // C184: the stop came in the content, before any user row: the
        // favorite (maybe untied from a title already gone) and the
        // position are still there.
        const afterStop = await readUserData(page, posed);
        expect(afterStop.favorite).not.toBeNull();
        expect(afterStop.positionSeconds).toBe(1200);

        // Préparer updates it in place since R5 (C216 a): no confirmation, no
        // other page; the rows the stop left out come back by difference, and
        // the poster counts the whole catalogue again.
        const prepare = poster.getByTestId('account-prepare');
        await expect(prepare).toBeEnabled();
        await prepare.click();
        await expect(prepare).toBeDisabled({ timeout: 5000 });
        await expect(page.locator('mat-dialog-container')).toHaveCount(0);
        await expect(prepare).toBeEnabled({ timeout: 90000 });
        await expect(page).toHaveURL(/\/workspace\/sources$/u);
        await expect(catalogue).toHaveText(whole, { timeout: 30000 });
        await expect(poster.getByTestId('account-busy')).toHaveCount(0);

        // C184: the favorite is tied to its title again, the position kept,
        // and the film back in the history — replayed from the journal the
        // delete kept if its title had gone.
        await expect
            .poll(() => readUserData(page, posed), { timeout: 20000 })
            .toEqual({
                favorite: { linked: true },
                positionSeconds: 1200,
                watched: true,
            });
        // And the favorite shows on the Favorites page (in-app navigation,
        // as aurora-pages-scrollbar.e2e.ts does: no reload).
        const favoritesPath = await page.evaluate(() => {
            const url = new URL(window.location.href);
            const root = url.pathname.slice(
                0,
                url.pathname.lastIndexOf('/workspace')
            );
            url.pathname = `${root}/workspace/global-favorites`;
            url.search = '';
            url.hash = '';
            window.history.pushState(null, '', url);
            window.dispatchEvent(new PopStateEvent('popstate'));
            return url.pathname;
        });
        await page.waitForURL((url) => url.pathname === favoritesPath);
        await expect(
            page.locator('app-unified-favorites-families')
        ).toBeVisible({ timeout: 20000 });
        await expect(page.locator('.fav-empty')).toHaveCount(0);
    } finally {
        await closeElectronApp(app);
    }
});
