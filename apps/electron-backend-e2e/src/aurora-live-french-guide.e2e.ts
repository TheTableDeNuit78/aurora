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
import { streamsAsked } from './support/streams-asked';
import {
    configureLiveFormat,
    expectLiveFormatPlaying,
} from './xtream-live-format.fixture';

// ---------------------------------------------------------------------------
// C330 b (Hugo, 3 Dec 2026 at 20:06: « B »): a channel of a French-speaking
// country other than France and France's rows on its guide are one channel.
// The `guide-fr` portal: « BE - FRANCE 2 HD » (10000) and « BE - TELETOON+
// HD » (10001) answer 200 without a byte; France 2's guide carries « FR -
// FRANCE 2 HD » (10003), Télétoon+'s only « FR - TÉLÉTOON +1 HD » (10004) —
// another hour, never taken for it.
// ---------------------------------------------------------------------------

const tile = (page: Page, word: string) =>
    page.locator(
        `app-grid-list.live-all-items-grid mat-card.grid-card--tile[aria-label*="${word}"]`
    );

test.describe('Aurora: a Belgian channel plays France’s on its guide (C330 b)', () => {
    test('plays France’s under its tile once its own sends nothing, never another hour', async ({
        dataDir,
        request,
    }, testInfo) => {
        test.setTimeout(300_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        try {
            await page.setViewportSize({ width: 1600, height: 900 });
            await configureLiveFormat(page, 'html5', 'ts');
            await addXtreamPortal(page, {
                username: 'guide-fr',
                password: 'guide-fr',
            });
            await waitForXtreamWorkspaceReady(page);
            await page.getByTestId('bar-tab-live').click();
            // A tile writes the country apart: « BE FRANCE 2 HD ».
            await expect(tile(page, 'BE FRANCE 2 HD')).toBeVisible({
                timeout: 60_000,
            });
            expect(await streamsAsked(request, 'guide-fr')).toEqual([]);

            // Belgium's France 2 sends nothing: France's plays under its
            // tile, without a click more and without a bar.
            await tile(page, 'BE FRANCE 2 HD').click();
            await expectLiveFormatPlaying(page, 'html5');
            await expect(page.getByTestId('live-versions')).toHaveCount(0);
            await expect(
                page.locator('app-playback-diagnostic-panel')
            ).toHaveCount(0);
            await expect(
                page
                    .locator('app-channel-list-item')
                    .filter({ hasText: 'BE - FRANCE 2 HD' })
            ).toHaveCount(1);
            expect(
                [...new Set(await streamsAsked(request, 'guide-fr'))].sort()
            ).toEqual([10000, 10003]);
            await page.mouse.move(0, 0);
            await page.screenshot({
                path: testInfo.outputPath('direct-belge-joue-la-france.png'),
            });

            // Belgium's Télétoon+ has only the +1 on its guide: the player
            // says it sends nothing, and the +1 is never played in its place.
            await page
                .locator('app-channel-list-item')
                .filter({ hasText: 'BE - TELETOON+ HD' })
                .click();
            await expect(
                page.getByTestId('playback-diagnostic-banner')
            ).toBeVisible({ timeout: 60_000 });
            const asked = await streamsAsked(request, 'guide-fr');
            expect(asked).toContain(10001);
            expect(asked).not.toContain(10004);
        } finally {
            await closeElectronApp(app);
        }
    });
});
