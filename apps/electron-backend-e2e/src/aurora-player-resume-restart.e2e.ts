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
// C143 a (Hugo, 25 Nov 2026 at 16:22, « C143A »): when the player resumes a
// title past 10 s, the old player's bandeau (`PlayerHost.tsx:3137-3159`) —
// « Reprise à 0:15 », « Recommencer depuis le début », × — for 10 s once it
// plays. Here the film, left at 0:15 of the 30 s WebM clip of
// `routePlayableStreams`, resumes from its sheet's « Continue », and « Start
// from the beginning » takes it back to 0. The suite runs in English.
// ---------------------------------------------------------------------------

const video = (page: Page) => page.locator('app-web-player-view video').first();

const currentTime = (page: Page) =>
    video(page).evaluate((element: HTMLVideoElement) => element.currentTime);

// Escape closes the sheet's player and stays on the sheet (one level per
// Escape, `portal-detail-shell.component.ts:288-294`); the header's back
// would leave the sheet.
async function closeSheetPlayer(page: Page): Promise<void> {
    await page.keyboard.press('Escape');
    await expect(page.locator('app-web-player-view')).toHaveCount(0, {
        timeout: 20_000,
    });
}

const savedEpisodeSeconds = (page: Page, playlistId: string) =>
    page.evaluate(
        async (id) =>
            (await window.electron.dbGetAllPlaybackPositions(id)).find(
                (row) => row.contentType === 'episode'
            )?.positionSeconds ?? 0,
        playlistId
    );

test.describe('Aurora: « Recommencer depuis le début » after a resume (C143 a)', () => {
    test('a film resumed at 0:15 offers to start over, and starts over at 0', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(240_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        await routePlayableStreams(page);
        try {
            await page.setViewportSize({ width: 1600, height: 900 });
            await addXtreamPortal(page, {
                username: 'marketing',
                password: 'marketing',
            });
            await waitForXtreamWorkspaceReady(page);
            const playlistId = xtreamPlaylistIdFromUrl(page.url());
            if (!playlistId)
                throw new Error('Xtream playlist route is missing');

            // Black Harbor, left at 0:15.
            await page.evaluate(async (id) => {
                const films = await window.electron.dbGetContent(id, 'movie');
                const film = films.find((row) => row.title === 'Black Harbor');
                if (!film) throw new Error('No Black Harbor');
                await window.electron.dbSavePlaybackPosition(id, {
                    contentXtreamId: film.xtream_id,
                    contentType: 'vod',
                    positionSeconds: 15,
                    durationSeconds: 7200,
                });
            }, playlistId);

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
            await expect(page.locator('.details__title')).toContainText(
                'Black Harbor',
                { timeout: 20_000 }
            );
            const primary = page.locator('[data-testid="vod-primary-action"]');
            // « Reprendre » (WORKSPACE.DASHBOARD.HERO_CONTINUE), in English.
            await expect(primary).toContainText('Continue', {
                timeout: 20_000,
            });

            await startAndConfirmPlayback(page, () => primary.click(), 1);
            await expect
                .poll(() => currentTime(page), { timeout: 15_000 })
                .toBeGreaterThanOrEqual(15);

            const bandeau = page.getByTestId('player-resume-offer');
            await expect(bandeau).toBeVisible({ timeout: 10_000 });
            await expect(bandeau).toContainText('Resumed at 0:15');
            const restart = page.getByTestId('player-resume-restart');
            await expect(restart).toHaveText('Start from the beginning');
            await expect(
                page.getByTestId('player-resume-close')
            ).toHaveAttribute('aria-label', 'Close');
            await page.screenshot({
                path: test.info().outputPath('resume-offer.png'),
            });

            await restart.click();
            await expect
                .poll(() => currentTime(page), { timeout: 5_000 })
                .toBeLessThan(5);
            await expect(bandeau).toHaveCount(0);
        } finally {
            await closeElectronApp(app);
        }
    });

    // The same bandeau on an episode: watched to 0:15 and closed with Escape,
    // then played again from its row, it resumes there (the episode's saved
    // place, `serial-details-playback.service.ts:323-331`) and offers to
    // start over.
    test('an episode watched to 0:15, played again, offers to start over', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(240_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        await routePlayableStreams(page);
        try {
            await page.setViewportSize({ width: 1600, height: 900 });
            await addXtreamPortal(page, { name: 'Resume Source' });
            await waitForXtreamWorkspaceReady(page);
            const playlistId = xtreamPlaylistIdFromUrl(page.url());
            if (!playlistId)
                throw new Error('Xtream playlist route is missing');
            await page.getByTestId('bar-tab-series').click();
            await page
                .locator('app-workspace-context-panel .category-item:visible')
                .first()
                .click();
            const card = page
                .locator('.category-content-layout mat-card')
                .first();
            await expect(card).toBeVisible({ timeout: 20_000 });
            await card.click();
            const firstEpisode = page.locator('.episode-item').first();
            await expect(firstEpisode).toBeVisible({ timeout: 20_000 });

            // Watched to 0:15, then closed: closing writes the place.
            await startAndConfirmPlayback(page, () => firstEpisode.click(), 1);
            await expect(page.getByTestId('player-resume-offer')).toHaveCount(
                0
            );
            await video(page).evaluate((element: HTMLVideoElement) => {
                element.currentTime = 15;
            });
            await expect
                .poll(() => currentTime(page), { timeout: 10_000 })
                .toBeGreaterThanOrEqual(15);
            await closeSheetPlayer(page);
            await expect
                .poll(() => savedEpisodeSeconds(page, playlistId), {
                    timeout: 15_000,
                })
                .toBeGreaterThanOrEqual(14);

            // Played again from its row, the sheet still open: it resumes,
            // and says so.
            await expect(firstEpisode).toBeVisible({ timeout: 20_000 });
            await startAndConfirmPlayback(page, () => firstEpisode.click(), 1);
            // Within 5 s: started at 0:00, it could not get to 0:14 by playing.
            await expect
                .poll(() => currentTime(page), { timeout: 5_000 })
                .toBeGreaterThanOrEqual(14);
            const bandeau = page.getByTestId('player-resume-offer');
            await expect(bandeau).toBeVisible({ timeout: 10_000 });
            await expect(bandeau).toContainText(/Resumed at 0:1[4-6]/);
            await page.screenshot({
                path: test.info().outputPath('resume-offer-episode.png'),
            });
            await page.getByTestId('player-resume-restart').click();
            await expect
                .poll(() => currentTime(page), { timeout: 5_000 })
                .toBeLessThan(5);
            await expect(bandeau).toHaveCount(0);
        } finally {
            await closeElectronApp(app);
        }
    });
});
