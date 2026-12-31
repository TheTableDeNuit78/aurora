import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import { configureLiveFormat } from './xtream-live-format.fixture';

// ---------------------------------------------------------------------------
// 3R-C361A-E2E-PLACE-GARDEE: on Hugo's account of one place, a dead channel
// answers 200 without a byte, then his provider keeps the place the failed
// player took ~70 s, refusing every channel with a 407 (the exe of 5 Dec
// 2026). The app said « Quelqu'un est déjà sur ce compte » there
// (3R-C361A-EXE-SANS-WARN). The `garde` portal does the same for 20 s
// (`held-live.ts`): the player says its channel failed, and a 407 met is read
// as the app's own place.
// ---------------------------------------------------------------------------

/** How long the `garde` portal keeps its place (`HELD_LIVE_FOR_MS`). */
const HELD_MS = 20_000;
/** Past the hold. */
const WATCHED_MS = HELD_MS + 10_000;

test.describe('Aurora: a dead channel whose provider keeps the only place a while (3R-C361A-E2E-PLACE-GARDEE)', () => {
    test('says it failed, and never that somebody is on the account', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(300_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        const tiles = page.locator(
            'app-grid-list.live-all-items-grid mat-card.grid-card--tile'
        );
        const somebody = page.getByText('Somebody is already on this account');
        try {
            await page.setViewportSize({ width: 1600, height: 900 });
            // The built-in player, so the app sees the stream stop; its
            // format left on « auto », as Hugo's: the `.m3u8` first, whose
            // empty 200 the player reads as a failure « HTTP 200 » (his exe,
            // `b-lecteur.png`) — a `.ts` read as nothing is another failure.
            await configureLiveFormat(page, 'html5');
            await addXtreamPortal(page, {
                username: 'garde',
                password: 'garde',
            });
            await waitForXtreamWorkspaceReady(page);
            await page.getByTestId('bar-tab-live').click();
            await expect(tiles.first()).toBeVisible({ timeout: 60_000 });

            const clicked = Date.now();
            await tiles.first().click();
            await expect(
                page.getByTestId('playback-diagnostic-banner')
            ).toBeVisible({ timeout: HELD_MS });

            // While the place is held, and once it is let go: never
            // somebody else.
            while (Date.now() - clicked < WATCHED_MS) {
                // A short timeout: a message shown even a moment fails it.
                await expect(somebody).toHaveCount(0, { timeout: 100 });
                await page.waitForTimeout(500);
            }
            await page.mouse.move(0, 0);
            await page.screenshot({
                path: test.info().outputPath('direct-place-gardee.png'),
            });
        } finally {
            await closeElectronApp(app);
        }
    });
});
