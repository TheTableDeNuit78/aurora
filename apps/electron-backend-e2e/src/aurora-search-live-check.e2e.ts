import type { Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    fillWorkspaceSearch,
    launchElectronApp,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';

// ---------------------------------------------------------------------------
// C239 g (Hugo, 30 Nov 2026 at 19:32: « quand on recherche une chaine il
// vérifie eux en premier et si on fait direct une autre recherche î arrête
// et fait la nouvelle »; 19:43: « le plan BRG »): the loupe's page tells the
// app's one checker the channels it draws, and their cards wear Direct's ⚠.
// The `versions` portal of 3R-T2: « CH - BOOMERANG HD » (10001) answers 200
// without a byte, « BE - BOOMERANG HD » (10004) and « FR - TF1 HD » (10002)
// loop a real clip. AURORA_LIVE_CHECK_EVERYWHERE_MS turns the shell's share
// of the checker on, as the app runs for him.
// ---------------------------------------------------------------------------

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

/** A search result's card, by its channel's name. */
const card = (page: Page, name: string) =>
    page
        .getByRole('main')
        .locator('app-content-card')
        .filter({
            has: page.getByRole('button', { name, exact: true }),
        });

test.describe('Aurora: the loupe’s channels are checked (C239 g)', () => {
    test('asks the channels a search draws, and marks the silent one with Direct’s ⚠', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(240_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir, {
            env: { AURORA_LIVE_CHECK_EVERYWHERE_MS: '0' },
        });
        const page = app.mainWindow;
        try {
            await page.setViewportSize({ width: 1600, height: 900 });
            await addXtreamPortal(page, {
                username: 'versions',
                password: 'versions',
            });
            await waitForXtreamWorkspaceReady(page);

            await fillWorkspaceSearch(page, 'BOOMERANG', { submit: true });
            await expect(page).toHaveURL(
                /\/workspace\/xtreams\/[^/]+\/search\?/
            );
            const silent = card(page, 'CH - BOOMERANG HD');
            const working = card(page, 'BE - BOOMERANG HD');
            await expect(silent).toBeVisible({ timeout: 30_000 });
            await expect(working).toBeVisible();

            // Its two channels asked, and they alone; the silent one kept.
            await expect
                .poll(() => page.evaluate(kept), { timeout: 120_000 })
                .toEqual([[10001], [10001, 10004]]);
            await expect(
                silent.getByTestId('content-card-muted')
            ).toBeVisible();
            await expect(
                silent.getByTestId('content-card-muted').locator('mat-icon')
            ).toHaveAttribute('data-mat-icon-name', 'warning');
            await expect(
                working.locator('.content-card__channel-mark')
            ).toHaveCount(0);

            // Another search: its channel is asked in turn, unmarked once
            // it answers.
            await fillWorkspaceSearch(page, 'TF1', { submit: true });
            const tf1 = card(page, 'FR - TF1 HD');
            await expect(tf1).toBeVisible({ timeout: 30_000 });
            await expect
                .poll(() => page.evaluate(kept), { timeout: 120_000 })
                .toEqual([[10001], [10001, 10002, 10004]]);
            await expect(
                tf1.locator('.content-card__channel-mark')
            ).toHaveCount(0);
        } finally {
            await closeElectronApp(app);
        }
    });
});
