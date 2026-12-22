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
import { quietLiveSweep } from './live-sweep-quiet.fixture';
import { configureLiveFormat } from './xtream-live-format.fixture';

// ---------------------------------------------------------------------------
// 3R-JUMELLES-MORTES-WARN (the 5th window, 5 Dec 2026): « FR: SOCCER PPV
// 132 » is sent twice under one name on Hugo's account, and both answer 200
// without a byte. The app tried one, then the other, but only the last one
// took its ⚠ — the tile, which shows the first, stayed without one, and each
// click lost 22 s again. The `mortes` portal sends « FR - BEIN SPORTS 1 HD »
// twice, both without a byte (10000 and 10001,
// live-versions-fixture.spec.ts). The background sweep is left quiet: the
// click alone asks.
// ---------------------------------------------------------------------------

const tile = (page: Page, ...words: string[]) =>
    page.locator(
        'app-grid-list.live-all-items-grid mat-card.grid-card--tile' +
            words.map((word) => `[aria-label*="${word}"]`).join('')
    );

/** The channels the app keeps as muted, all accounts together, sorted. */
const mutedIds = () =>
    Object.keys(localStorage)
        .filter(
            (key) =>
                key.startsWith('aurora-muted-titles-') && key.endsWith('-live')
        )
        .flatMap(
            (key) => JSON.parse(localStorage.getItem(key) ?? '[]') as unknown[]
        )
        .map(Number)
        .sort((a, b) => a - b);

const asked = (page: Page, id: number) =>
    page.waitForRequest(
        (request) =>
            new RegExp(`(\\/|%2F)${id}\\.(ts|m3u8)\\b`, 'i').test(
                request.url()
            ),
        { timeout: 90_000 }
    );

test.describe('Aurora: a channel whose versions all send nothing (3R-JUMELLES-MORTES-WARN)', () => {
    test('tries each version, then each takes its ⚠, the tile too', async ({
        dataDir,
        request,
    }, testInfo) => {
        test.setTimeout(300_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        try {
            await page.setViewportSize({ width: 1600, height: 900 });
            // The built-in player, its format left on « auto », as Hugo's:
            // the `.m3u8` first, whose empty 200 the player reads as a
            // failure « HTTP 200 » — its server answered (3R-WARN-DES-ECHEC).
            await configureLiveFormat(page, 'html5');
            await addXtreamPortal(page, {
                username: 'mortes',
                password: 'mortes',
            });
            await waitForXtreamWorkspaceReady(page);
            await quietLiveSweep(page, request, {
                username: 'mortes',
                password: 'mortes',
            });
            await page.getByTestId('bar-tab-live').click();
            await expect(tile(page, 'BEIN SPORTS 1')).toBeVisible({
                timeout: 60_000,
            });
            await expect(
                page.locator(
                    'app-grid-list.live-all-items-grid [data-test-id="channel-tile-muted"]'
                )
            ).toHaveCount(0);
            expect(await page.evaluate(mutedIds)).toEqual([]);

            // One click: the first version, then the other one.
            const first = asked(page, 10000);
            const second = asked(page, 10001);
            await tile(page, 'BEIN SPORTS 1').first().click();
            await first;
            await second;

            // Each version kept as muted, not only the last one tried.
            await expect
                .poll(() => page.evaluate(mutedIds), { timeout: 90_000 })
                .toEqual([10000, 10001]);
            // Its row in the list beside the player takes its ⚠ — the row
            // shows the first version, the one that stayed without it.
            const rows = page
                .locator('app-channel-list-item')
                .filter({ hasText: 'BEIN SPORTS 1' });
            await expect(rows).not.toHaveCount(0);
            await expect(
                rows.filter({
                    hasNot: page.locator('[data-test-id="channel-list-muted"]'),
                })
            ).toHaveCount(0, { timeout: 30_000 });
            // Only these two: the channels that play keep no ⚠.
            expect(await page.evaluate(mutedIds)).toEqual([10000, 10001]);
            await page.mouse.move(0, 0);
            await page.screenshot({
                path: testInfo.outputPath('direct-jumelles-mortes.png'),
            });
        } finally {
            await closeElectronApp(app);
        }
    });
});
