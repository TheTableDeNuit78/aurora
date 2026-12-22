import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';

// ---------------------------------------------------------------------------
// C239 b (Hugo, 30 Nov 2026 at 19:32: « 239 dans direct faudrzit faire les
// chaines quon voit nan ? […] les autres quin voit pas ect ne le fzir pas »;
// 19:43: « le plan BRG »): the app's one checker asks only what a screen
// shows — no more of his country's channels asked wherever he is (3R-T1's
// C230 a′, gone). The `versions` portal of 3R-T2: « FR - FRANCE 2 FHD ◉ »
// (10000) and « CH - BOOMERANG HD » (10001) answer 200 without a byte; the
// four others (10002-10005) loop a real clip. Under e2e the shell's share of
// the checker is off (`liveCheckEverywhereMs` -1): AURORA_LIVE_CHECK_EVERYWHERE_MS
// turns it on at once, as the app runs for him.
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

test.describe('Aurora: only the channels a screen shows are checked (C239 b)', () => {
    test('asks nothing while no screen shows a channel, then Direct’s as it opens', async ({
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
            // The checker knows the account (on, at once), and no screen
            // shows a channel of it: before C239 b, its four « FR » channels
            // were asked within seconds here.
            await page.waitForTimeout(30_000);
            expect(await page.evaluate(kept)).toEqual([[], []]);

            // Direct opens: its six tiles are on screen, each asked.
            await page.getByTestId('bar-tab-live').click();
            await expect
                .poll(() => page.evaluate(kept), { timeout: 120_000 })
                .toEqual([
                    [10000, 10001],
                    [10000, 10001, 10002, 10003, 10004, 10005],
                ]);
        } finally {
            await closeElectronApp(app);
        }
    });
});
