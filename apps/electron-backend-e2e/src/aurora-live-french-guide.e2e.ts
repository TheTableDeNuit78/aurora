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
    configureLiveFormat,
    expectLiveFormatPlaying,
} from './xtream-live-format.fixture';

// ---------------------------------------------------------------------------
// C330 b (Hugo, 3 Dec 2026 at 20:06: « B »): a channel of a French-speaking
// country other than France and France's rows on its guide are one channel.
// The `guide-fr` portal: « BE - FRANCE 2 HD » and « BE - TELETOON+ HD »
// answer 200 without a byte; France 2's guide carries « FR - FRANCE 2 HD »,
// Télétoon+'s only « FR - TÉLÉTOON +1 HD » — another hour, never taken for
// it. Nothing is clicked before the background has asked them all.
// ---------------------------------------------------------------------------

const tile = (page: Page, ...words: string[]) =>
    page.locator(
        'app-grid-list.live-all-items-grid mat-card.grid-card--tile' +
            words.map((word) => `[aria-label*="${word}"]`).join('')
    );

/** What the app keeps of the account's channels: [silent ids, asked ids]. */
const kept = () => {
    const ids = (
        prefix: string,
        suffix: string,
        read: (entry: unknown) => unknown
    ) =>
        Object.keys(localStorage)
            .filter((key) => key.startsWith(prefix) && key.endsWith(suffix))
            .flatMap(
                (key) =>
                    JSON.parse(localStorage.getItem(key) ?? '[]') as unknown[]
            )
            .map(read)
            .map(Number)
            .sort((a, b) => a - b);
    return [
        ids('aurora-muted-titles-', '-live', (id) => id),
        ids('aurora-live-asked-', '', (entry) => (entry as unknown[])[0]),
    ];
};

test.describe('Aurora: a Belgian channel plays France’s on its guide (C330 b)', () => {
    test('takes its ⚠ off and plays France’s under its tile, never another hour', async ({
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

            await expect
                .poll(() => page.evaluate(kept), { timeout: 120_000 })
                .toEqual([
                    [10000, 10001],
                    [10000, 10001, 10002, 10003, 10004, 10005],
                ]);
            // Belgium's France 2 has France's on its guide, which plays — no
            // ⚠; Télétoon+ has only the +1 there — its ⚠ stays, the only one.
            const marks = page.locator(
                'app-grid-list.live-all-items-grid [data-test-id="channel-tile-muted"]'
            );
            await expect(marks).toHaveCount(1, { timeout: 30_000 });
            await expect(
                tile(page, 'BE TELETOON+ HD').locator(
                    '[data-test-id="channel-tile-muted"]'
                )
            ).toHaveCount(1);
            await page.mouse.move(0, 0);
            await page.screenshot({
                path: testInfo.outputPath(
                    'direct-belge-sans-avertissement.png'
                ),
            });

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
            await page.mouse.move(0, 0);
            await page.screenshot({
                path: testInfo.outputPath('direct-belge-joue-la-france.png'),
            });
        } finally {
            await closeElectronApp(app);
        }
    });
});
