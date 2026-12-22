import type { Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    openSettings,
    openSettingsSection,
    resetMockServers,
    saveSettings,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import { quietLiveSweep } from './live-sweep-quiet.fixture';
import { configureLiveFormat } from './xtream-live-format.fixture';

// ---------------------------------------------------------------------------
// 3R-DIRECT-ATTENTE-MOT (Hugo, 7 Dec 2026 at 16:17: « defois ile st long le
// rond et donc au debut je pensais quil ne voulait jamais partir »): a
// channel whose stream gives nothing is tried again in silence — another
// version, a twin — under the same spinner, ~11 s each on his provider, and
// no word said the app was working. Past 5 s without a picture, a word at
// the bottom of the screen; at once as another source is tried; gone once
// nothing follows. The `mortes` portal sends « FR - BEIN SPORTS 1 HD » twice,
// both without a byte (10000 and 10001, as aurora-live-dead-twins.e2e.ts);
// each answer is held 8 s here, as slow as his provider's, so each word
// stays long enough to be read. The background sweep is left quiet.
// ---------------------------------------------------------------------------

const SLOW = 'La chaîne met du temps à répondre…';
const OTHER_SOURCE = 'La chaîne ne répond pas, j’essaie une autre source…';
/** How long each version's empty answer is held. */
const HELD_MS = 8_000;

const tile = (page: Page, ...words: string[]) =>
    page.locator(
        'app-grid-list.live-all-items-grid mat-card.grid-card--tile' +
            words.map((word) => `[aria-label*="${word}"]`).join('')
    );

/** A request for the stream `id`, direct or through the app's proxy. */
const streamOf = (id: number) =>
    new RegExp(`(\\/|%2F)${id}\\.(ts|m3u8)\\b`, 'i');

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
    page.waitForRequest((request) => streamOf(id).test(request.url()), {
        timeout: 90_000,
    });

test.describe('Aurora: a word while a channel of Direct is slow to start (3R-DIRECT-ATTENTE-MOT)', () => {
    test('says it is slow past 5 s, then that another source is tried, and the word goes once nothing follows', async ({
        dataDir,
        request,
    }, testInfo) => {
        test.setTimeout(300_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        try {
            await page.setViewportSize({ width: 1600, height: 900 });
            // The built-in player, its format left on « auto », as Hugo's.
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
            // The suite runs in English; Hugo reads Aurora in French.
            await openSettings(page);
            await openSettingsSection(page, 'general');
            await page.getByTestId('select-language').click();
            await page.getByTestId('fr').click();
            await saveSettings(page);
            await expect(page.locator('html')).toHaveAttribute('lang', 'fr');
            await page.getByTestId('bar-tab-live').click();
            await expect(tile(page, 'BEIN SPORTS 1')).toBeVisible({
                timeout: 60_000,
            });
            await expect(page.getByText(SLOW)).toHaveCount(0);
            await expect(page.getByText(OTHER_SOURCE)).toHaveCount(0);

            // Each version's empty answer comes 8 s late, as a slow
            // provider's would.
            await page.route(
                (url) =>
                    streamOf(10000).test(url.href) ||
                    streamOf(10001).test(url.href),
                async (route) => {
                    await new Promise((resolve) =>
                        setTimeout(resolve, HELD_MS)
                    );
                    // The player may have let it go meanwhile.
                    await route.continue().catch(() => undefined);
                }
            );

            const first = asked(page, 10000);
            const second = asked(page, 10001);
            await tile(page, 'BEIN SPORTS 1').first().click();
            await first;
            // 5 s without a picture: the word says it is slow.
            await expect(page.getByText(SLOW)).toBeVisible({
                timeout: 15_000,
            });
            await page.screenshot({
                path: testInfo.outputPath('direct-mot-lent.png'),
            });

            // The other version, tried in silence: the word says so.
            await second;
            await expect(page.getByText(OTHER_SOURCE)).toBeVisible();
            // One bar at a time.
            await expect(page.getByText(SLOW)).toHaveCount(0);
            await expect(page.getByText(OTHER_SOURCE)).toHaveCount(1);
            await page.screenshot({
                path: testInfo.outputPath('direct-mot-autre-source.png'),
            });

            // Nothing follows: each version takes its ⚠, and the word goes.
            await expect
                .poll(() => page.evaluate(mutedIds), { timeout: 90_000 })
                .toEqual([10000, 10001]);
            await expect(page.getByText(OTHER_SOURCE)).toHaveCount(0, {
                timeout: 30_000,
            });
            await expect(page.getByText(SLOW)).toHaveCount(0);
        } finally {
            await closeElectronApp(app);
        }
    });
});
