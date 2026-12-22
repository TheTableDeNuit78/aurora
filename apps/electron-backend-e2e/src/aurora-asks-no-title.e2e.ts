import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import { passTime } from './support/fake-time';
import { streamsAsked } from './support/streams-asked';

// ---------------------------------------------------------------------------
// 3R-ENLEVER-NE-REPONDENT-PAS-F4 (Hugo, 18 Dec 2026 at 23:19: « tous les
// trucs en lien avec masquer ceux qui ne répondent pas pour film, série et
// direct. Parce qu'en vrai c'est chiant si ça fouille en arrière-plan »): the
// app asks its provider for no stream he did not start. The `muted` portal
// answers every title 200 without a byte: before, its channels on screen were
// asked one by one, a film's page asked for its film as it opened, and each
// got a ⚠.
// ---------------------------------------------------------------------------

/** Past the checker's old minute between two looks at what is shown. */
const WATCHED_MS = 70_000;

test.describe('Aurora asks its provider for no title he did not start', () => {
    test('nothing on the home page, on Direct nor on a film’s page; then the channel clicked, alone', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(240_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        const tiles = page.locator(
            'app-grid-list.live-all-items-grid mat-card.grid-card--tile'
        );
        const films = page.locator(
            'app-grid-list.category-content-grid--showcase mat-card'
        );
        const asked = () => streamsAsked(request, 'muted');
        try {
            await page.clock.install();
            await page.setViewportSize({ width: 1600, height: 900 });
            await addXtreamPortal(page, {
                username: 'muted',
                password: 'muted',
            });
            await waitForXtreamWorkspaceReady(page);

            await page.getByTestId('bar-tab-live').click();
            await expect(tiles.first()).toBeVisible({ timeout: 60_000 });
            await passTime(page, WATCHED_MS);
            expect(await asked()).toEqual([]);

            await page.getByTestId('bar-tab-movies').click();
            await expect(films.first()).toBeVisible({ timeout: 30_000 });
            await films.first().click();
            await expect(
                page.locator('app-portal-detail-shell h1')
            ).toBeVisible({ timeout: 30_000 });
            await passTime(page, 10_000);
            expect(await asked()).toEqual([]);

            // He starts one: its stream alone is asked.
            await page.getByTestId('bar-tab-live').click();
            await expect(tiles.first()).toBeVisible({ timeout: 60_000 });
            await tiles.first().click();
            await expect
                .poll(async () => (await asked()).length, { timeout: 30_000 })
                .toBeGreaterThan(0);
            await passTime(page, WATCHED_MS);
            expect(new Set(await asked()).size).toBe(1);
        } finally {
            await closeElectronApp(app);
        }
    });
});
