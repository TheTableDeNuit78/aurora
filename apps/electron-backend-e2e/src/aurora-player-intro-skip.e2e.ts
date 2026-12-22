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

// ---------------------------------------------------------------------------
// Idea 16 (CHOISIES.md:74-79; Hugo, 22 Nov 2026 at 14:56, C105, then 15:09
// « commencer a code »): « Passer le générique — le générique de début marqué
// une fois pour la saison […], puis sauté d'un clic ou tout seul », « avec 8 s
// pour le revoir ». The old player's `generique.ts` and `fin-episode.ts`,
// adapted to IPTVnator's shared controls: marked from the settings panel on
// one episode, the opening is skipped in the next one of the same season.
// The episodes play the 30 s WebM clip of `routePlayableStreams`.
// ---------------------------------------------------------------------------

const MARKS_KEY = 'aurora:player:intro-marks';

const video = (page: Page) => page.locator('app-web-player-view video').first();

const currentTime = (page: Page) =>
    video(page).evaluate((element: HTMLVideoElement) => element.currentTime);

/** Paused at `seconds`, so the menu's buttons name that moment. */
async function pauseAt(page: Page, seconds: number): Promise<void> {
    await video(page).evaluate((element: HTMLVideoElement, at: number) => {
        element.pause();
        element.currentTime = at;
    }, seconds);
}

async function openSettings(page: Page): Promise<void> {
    await page.locator('app-web-player-view').hover();
    await page.getByTestId('player-controls-settings-button').click();
    await expect(page.getByTestId('player-settings-intro')).toBeVisible({
        timeout: 10_000,
    });
}

test.describe('Aurora: « Passer le générique » (idea 16)', () => {
    test('an opening marked on one episode is skipped in the next, with 8 s to watch it again', async ({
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
            await addXtreamPortal(page, { name: 'Intro Source' });
            await waitForXtreamWorkspaceReady(page);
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

            // The first episode: nothing marked yet, the menu says how.
            await startAndConfirmPlayback(page, () => firstEpisode.click());
            await expect(page.getByTestId('player-intro-skip')).toHaveCount(0);
            await pauseAt(page, 3);
            await openSettings(page);
            const markStart = page.getByTestId('player-intro-mark-start');
            await expect(markStart).toHaveText('The intro starts here (0:03)');
            await markStart.click();
            await pauseAt(page, 12);
            const markEnd = page.getByTestId('player-intro-mark-end');
            await expect(markEnd).toHaveText('The intro ends here (0:12)');
            await markEnd.click();
            await expect(page.getByTestId('player-intro-note')).toContainText(
                'Intro saved.'
            );
            const marks = await page.evaluate(
                (key) => JSON.parse(localStorage.getItem(key) ?? '{}'),
                MARKS_KEY
            );
            expect(
                Object.values(marks).map((mark) =>
                    (mark as number[]).slice(0, 2)
                )
            ).toEqual([[3, 12]]);
            await page.getByTestId('player-settings-close').click();

            // The next episode of the season: skipped by itself at 3 s.
            await page.locator('app-web-player-view').hover();
            await startAndConfirmPlayback(page, () =>
                page.getByTestId('player-controls-next-episode').click()
            );
            await expect
                .poll(() => currentTime(page), { timeout: 15_000 })
                .toBeGreaterThanOrEqual(12);
            const rewatch = page.getByTestId('player-intro-rewatch');
            await expect(rewatch).toHaveText('Watch intro again');
            await page.screenshot({
                path: test.info().outputPath('intro-rewatch.png'),
            });

            // « Revoir » goes back to its start; « Passer » then skips it.
            await rewatch.click();
            await expect
                .poll(() => currentTime(page), { timeout: 5_000 })
                .toBeLessThan(8);
            const skip = page.getByTestId('player-intro-skip');
            await expect(skip).toHaveText('Skip intro');
            await skip.click();
            await expect
                .poll(() => currentTime(page), { timeout: 5_000 })
                .toBeGreaterThanOrEqual(12);
            await expect(skip).toHaveCount(0);
        } finally {
            await closeElectronApp(app);
        }
    });
});
