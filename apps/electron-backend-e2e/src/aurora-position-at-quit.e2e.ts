import type { Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import {
    routePlayableStreams,
    startAndConfirmPlayback,
} from './playable-stream-fixture';
import { xtreamPlaylistIdFromUrl } from './xtream-import-wait';

// ---------------------------------------------------------------------------
// 3R-POSITION-ARRET (Hugo, 30 Nov 2026 at 20:04: « au moment où je quitte la
// série ou le film, ça doit bien enregistrer la dernière position […] il ne
// faudrait vraiment pas créer d'erreur et rien oublier »). The sheet's player
// writes at most once per 15 s (`inline-playback-position-writer.ts`), so a
// film quit at 0:07 had its last write at 0:00. Quitting Aurora — the real
// `app.quit()`, through `will-quit` — now writes the held-back second as the
// window goes, and the quit waits for it (`held-writes.ts`). Relaunched on
// the same data, the film is where it was left.
// ---------------------------------------------------------------------------

const video = (page: Page) => page.locator('app-web-player-view video').first();

const currentTime = (page: Page) =>
    video(page).evaluate((element: HTMLVideoElement) => element.currentTime);

const savedFilmSeconds = (page: Page, playlistId: string) =>
    page.evaluate(
        async (id) =>
            (await window.electron.dbGetAllPlaybackPositions(id)).find(
                (row) => row.contentType === 'vod'
            )?.positionSeconds ?? -1,
        playlistId
    );

test.describe('Aurora: quitting during a film keeps its last second (3R-POSITION-ARRET)', () => {
    test('a film quit at 0:07 resumes at 0:07, not at its last 15 s write', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(240_000);
        await resetMockServers(request, ['xtream']);
        const first = await launchElectronApp(dataDir);
        const page = first.mainWindow;
        await routePlayableStreams(page);
        let playlistId: string | null = null;
        let quitAt = 0;
        let beforeQuit = -1;
        try {
            await page.setViewportSize({ width: 1600, height: 900 });
            await addXtreamPortal(page, { name: 'Quit Source' });
            await waitForXtreamWorkspaceReady(page);
            playlistId = xtreamPlaylistIdFromUrl(page.url());
            if (!playlistId)
                throw new Error('Xtream playlist route is missing');

            await page.getByTestId('bar-tab-movies').click();
            await expect(page).toHaveURL(/\/vod/);
            await page
                .locator('app-workspace-context-panel .category-item:visible')
                .first()
                .click();
            const card = page
                .locator('.category-content-layout mat-card')
                .first();
            await expect(card).toBeVisible({ timeout: 20_000 });
            await card.click();
            const primary = page.locator('[data-testid="vod-primary-action"]');
            await expect(primary).toBeVisible({ timeout: 20_000 });

            // Played from 0:00, never moved by hand: no seek forces a write.
            await startAndConfirmPlayback(page, () => primary.click(), 1);
            await expect
                .poll(() => currentTime(page), { timeout: 20_000 })
                .toBeGreaterThanOrEqual(7);
            // The throttle still holds 0:07 back: the database has 0:00-0:02.
            beforeQuit = await savedFilmSeconds(page, playlistId);
            quitAt = Math.floor(await currentTime(page));
            expect(beforeQuit).toBeLessThan(quitAt - 3);
        } finally {
            // `ElectronApplication.close()` runs `app.quit()`: the real quit.
            await closeElectronApp(first);
        }

        if (!playlistId) throw new Error('Xtream playlist route is missing');
        const id = playlistId;
        const second = await launchElectronApp(dataDir);
        try {
            const afterQuit = await savedFilmSeconds(second.mainWindow, id);
            test.info().annotations.push({
                type: 'positions',
                description: `before quit ${beforeQuit} s, quit at ${quitAt} s, relaunched at ${afterQuit} s`,
            });
            // The last timeupdate (~4 per second) can trail `quitAt` by < 1 s.
            expect(afterQuit).toBeGreaterThanOrEqual(quitAt - 1);
        } finally {
            await closeElectronApp(second);
        }
    });
});
