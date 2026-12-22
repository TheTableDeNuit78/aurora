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
import { configureLiveFormat } from './xtream-live-format.fixture';

// ---------------------------------------------------------------------------
// C179 (Hugo, 29 Nov 2026 at 02:27: « s'il y a déjà une personne dessus,
// mettre du coup le message. Pour dire qu'il y a quelqu'un sur le compte »):
// the `ailleurs` portal refuses every channel with a 407 while somebody else
// holds one of its 2 places, and the player says so.
// 3R-C179-M3U8-F4 (the 4th window, 10 Dec 2026): on a copy of Hugo's profile
// (his Direct in m3u8), nothing but « Impossible de charger le flux » came in
// 60 s in the packaged app — asked in both formats. What his account has and
// `ailleurs` had not: the channel's versions (« TF1 HEVC » has six) —
// `ailleurs-versions`, « FR - FRANCE 2 FHD ◉ » and its « HD ». Chromium hands
// the player no 407 (`net::ERR_UNEXPECTED_PROXY_AUTH`, no status): each
// version refused so was taken for a place of Hugo's.
// ---------------------------------------------------------------------------

/**
 * 3R-DELAI-CHAINE-RATEE-10S-F4 (the 4th window, 10 Dec 2026): from the click
 * on a channel to « Somebody is already on this account ». The word waited for
 * the hold « Compte plein » kept 10 s after a start; that hold is gone: 550 to
 * 603 ms measured then (read every 50 ms). Five times that, for a loaded
 * machine.
 */
const ACCOUNT_WORD_WITHIN_MS = 3_000;
const SOMEBODY = 'Somebody is already on this account';

const rootTiles = (page: Page) =>
    page.locator('app-grid-list.live-all-items-grid mat-card.grid-card--tile');
const firstTile = (page: Page) => rootTiles(page).first();
/** The channel that has a version. */
const versionedTile = (page: Page) =>
    rootTiles(page).and(page.locator('[aria-label*="FRANCE 2 FHD"]'));

/** The player's message, read every 50 ms: Playwright's own retries wait up to 1 s. */
const message = (page: Page) =>
    page.evaluate(
        () =>
            document.querySelector(
                '[data-test-id="playback-diagnostic-banner"]'
            )?.textContent ?? ''
    );

async function openDirect(
    page: Page,
    account: string,
    format: 'ts' | 'm3u8'
): Promise<void> {
    await page.setViewportSize({ width: 1600, height: 900 });
    await configureLiveFormat(page, 'html5', format);
    await addXtreamPortal(page, { username: account, password: account });
    await waitForXtreamWorkspaceReady(page);
    await page.getByTestId('bar-tab-live').click();
    await expect(rootTiles(page).first()).toBeVisible({ timeout: 60_000 });
}

test.describe('Aurora: a channel its provider refuses with a 407', () => {
    for (const { label, account, format, tile } of [
        { label: 'ts', account: 'ailleurs', format: 'ts', tile: firstTile },
        { label: 'm3u8', account: 'ailleurs', format: 'm3u8', tile: firstTile },
        {
            label: 'm3u8, a version tried before',
            account: 'ailleurs-versions',
            format: 'm3u8',
            tile: versionedTile,
        },
        {
            label: 'ts, a version tried before',
            account: 'ailleurs-versions',
            format: 'ts',
            tile: versionedTile,
        },
    ] as const)
        test(`says somebody else is on the account (C179, ${label})`, async ({
            dataDir,
            request,
        }) => {
            test.setTimeout(300_000);
            await resetMockServers(request, ['xtream']);
            const app = await launchElectronApp(dataDir);
            const page = app.mainWindow;
            try {
                await openDirect(page, account, format);

                await tile(page).click();
                const clicked = Date.now();
                await expect
                    .poll(() => message(page), {
                        timeout: 90_000,
                        intervals: [50],
                    })
                    .toContain(SOMEBODY);
                const took = Date.now() - clicked;
                test.info().annotations.push({
                    type: 'account-in-use-word-ms',
                    description: String(took),
                });
                expect(took).toBeLessThan(ACCOUNT_WORD_WITHIN_MS);
                await page
                    .getByTestId('playback-diagnostic-banner')
                    .screenshot({
                        path: test
                            .info()
                            .outputPath('direct-compte-ailleurs.png'),
                    });
            } finally {
                await closeElectronApp(app);
            }
        });

    // S2-1 (Hugo, 28 Nov 2026 at 20:30): his provider refuses some channels
    // at once with a 407 while nobody holds the account (the `refuse` portal,
    // 0 of 1 place): the channel's own refusal, nobody is named.
    test('names nobody when nobody else is on the account (S2-1)', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(300_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        try {
            await openDirect(page, 'refuse', 'ts');

            await firstTile(page).click();
            await expect
                .poll(() => message(page), { timeout: 90_000 })
                .not.toBe('');
            // Past the account's read: the word would be there by now.
            await page.waitForTimeout(ACCOUNT_WORD_WITHIN_MS);
            expect(await message(page)).not.toContain(SOMEBODY);
        } finally {
            await closeElectronApp(app);
        }
    });
});
