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

// S2-8 (Hugo, 28 Nov 2026 at 20:38: « Il y a à droite, il y a à suivre tous
// les épisodes de la saison 1 et 2 qui se suivent. Mais quand je clique sur
// l'épisode 3, l'épisode 1 et 2 est masqué. Donc je peux pas revenir dessus.
// J'aimerais bien qu'on garde l'épisode 1 ou 2, enfin tout ce qui est avant
// quand je clique sur un épisode »). The default mock series has 3 seasons of
// 8 episodes; the episodes play the WebM clip of `routePlayableStreams`.

const railRows = (page: Page) =>
    page.locator('app-up-next-rail [data-testid="up-next-episode"]');

/** Each rail row's `SxxEyy` label, the playing one marked with a `*`. */
async function railLabels(page: Page): Promise<string[]> {
    return railRows(page).evaluateAll((rows) =>
        rows.map(
            (row) =>
                (
                    row.querySelector('.up-next__label')?.firstChild
                        ?.textContent ?? ''
                ).trim() +
                (row.getAttribute('aria-current') === 'true' ? '*' : '')
        )
    );
}

/** The playing row lies inside the rail list's visible box. */
async function playingRowInView(page: Page): Promise<boolean> {
    return page.locator('app-up-next-rail .up-next__list').evaluate((list) => {
        const row = list.querySelector('[aria-current="true"]');
        if (!row) {
            return false;
        }
        const view = list.getBoundingClientRect();
        const box = row.getBoundingClientRect();
        return box.top >= view.top - 1 && box.bottom <= view.bottom + 1;
    });
}

test.describe('Aurora: « À suivre » keeps the episodes before the playing one (S2-8)', () => {
    test('playing the 3rd episode keeps the 1st and 2nd above it, and one of them plays again from the rail', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(180_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        await routePlayableStreams(page);
        try {
            // Wide and short: the stage is wider than 16:9, so the rail shows.
            await page.setViewportSize({ width: 1900, height: 800 });
            await addXtreamPortal(page, { name: 'Up Next Source' });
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
            const episodes = page.locator('.episode-item');
            await expect(episodes.nth(2)).toBeVisible({ timeout: 20_000 });

            await startAndConfirmPlayback(page, () => episodes.nth(2).click());
            await expect(railRows(page).first()).toBeVisible({
                timeout: 20_000,
            });
            await expect
                .poll(async () => (await railLabels(page)).slice(0, 4))
                .toEqual(['S01E01', 'S01E02', 'S01E03*', 'S01E04']);
            expect.soft(await playingRowInView(page)).toBe(true);
            await test.info().attach('episode-3', {
                body: await page.screenshot(),
                contentType: 'image/png',
            });

            // Back to the 1st from the rail: it plays, and the list still
            // holds the 2nd and 3rd after it.
            await railRows(page).first().click();
            await expect
                .poll(async () => (await railLabels(page)).slice(0, 3), {
                    timeout: 20_000,
                })
                .toEqual(['S01E01*', 'S01E02', 'S01E03']);
            expect.soft(await playingRowInView(page)).toBe(true);
            await test.info().attach('episode-1', {
                body: await page.screenshot(),
                contentType: 'image/png',
            });
        } finally {
            await closeElectronApp(app);
        }
    });
});
