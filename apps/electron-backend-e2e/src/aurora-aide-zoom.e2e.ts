import {
    closeElectronApp,
    expect,
    launchElectronApp,
    test,
} from './electron-test-fixtures';

/**
 * 3R-AIDE-ZOOM-ETROIT (seen by the 1 in the exe, 8 Dec 2026 at 05:51): in
 * the « ? » help, the zoom row's two chords (Ctrl + +, Ctrl + −) kept all
 * their width, and « Zoom avant ou arrière » stood one word per line. The
 * chords now wrap under each other before a label is squeezed. The zoom
 * row only exists in the desktop app (Electron-only shortcuts), hence here.
 */
test.describe('@electron the « ? » help keeps its labels readable', () => {
    test('the zoom row keeps its label on two lines at most', async ({
        dataDir,
    }) => {
        const app = await launchElectronApp(dataDir);

        try {
            const page = app.mainWindow;
            // The size of Hugo's window in the exe (1264 × 681).
            await app.electronApp.evaluate(({ BrowserWindow }) => {
                BrowserWindow.getAllWindows()[0]?.setContentSize(1264, 681);
            });
            await expect
                .poll(() => page.evaluate(() => window.innerWidth))
                .toBe(1264);

            const more = page.locator('[data-test-id="rail-more"]');
            await expect(more).toBeVisible({ timeout: 20_000 });
            await more.focus();
            await page.keyboard.press('?');
            const help = page.locator(
                'app-workspace-keyboard-shortcuts-dialog'
            );
            await expect(help).toBeVisible();

            const zoom = help.locator('.shortcuts-dialog__row').filter({
                has: page.locator(
                    '.shortcuts-dialog__chord[aria-label="Control + Plus"]'
                ),
            });
            await expect(zoom).toHaveCount(1);
            const label = await zoom
                .locator('.shortcuts-dialog__label')
                .evaluate((element) => {
                    const lineHeight = parseFloat(
                        getComputedStyle(element).lineHeight
                    );
                    return Math.round(
                        element.getBoundingClientRect().height / lineHeight
                    );
                });
            expect(label).toBeLessThanOrEqual(2);

            // No row of the help squeezes its label under a quarter of it
            // (the zoom label had 13 % of its row before).
            const squeezed = await help
                .locator('.shortcuts-dialog__row')
                .evaluateAll((rows) =>
                    rows
                        .map((row) => {
                            const text = row.querySelector(
                                '.shortcuts-dialog__label'
                            ) as HTMLElement;
                            return {
                                label: text.textContent?.trim() ?? '',
                                share:
                                    text.getBoundingClientRect().width /
                                    row.getBoundingClientRect().width,
                            };
                        })
                        .filter((row) => row.share < 1 / 4)
                );
            expect(squeezed).toEqual([]);
        } finally {
            await closeElectronApp(app);
        }
    });
});
