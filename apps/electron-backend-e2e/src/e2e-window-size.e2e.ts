import {
    closeElectronApp,
    expect,
    launchElectronApp,
    test,
} from './electron-test-fixtures';

/**
 * The bench keeps the app's own 1280×720 main window whatever the machine's
 * screen (3O-E2E-ECRAN-1024-FENETRE-1280-F2, e2e-window-size.cjs). A
 * switched-off screen makes Windows fall back to 1024×768: the app then cuts
 * its window down to the work area, and e2e that pass on a real screen fell
 * in that 1008×681 view (14 Dec 2026). Both launches are checked: the first
 * one, which the app centres (and Windows' centring fits the window back
 * into the work area), and a relaunch at the saved bounds.
 */
test('@electron the main window opens at the app’s 1280×720 on a first launch and a relaunch, whatever the screen', async ({
    dataDir,
}) => {
    test.setTimeout(60_000);
    for (const launch of ['first launch', 'relaunch']) {
        const app = await launchElectronApp(dataDir);
        try {
            const size = await app.electronApp.evaluate(({ BrowserWindow }) => {
                const [mainWindow] = BrowserWindow.getAllWindows();
                const { width, height } = mainWindow.getBounds();
                const [contentWidth, contentHeight] =
                    mainWindow.getContentSize();
                return { width, height, contentWidth, contentHeight };
            });
            expect(
                { width: size.width, height: size.height },
                `${launch}: the window`
            ).toEqual({ width: 1280, height: 720 });
            // The page lays out in the window's whole content area.
            expect(
                await app.mainWindow.evaluate(() => ({
                    width: window.innerWidth,
                    height: window.innerHeight,
                })),
                `${launch}: the view`
            ).toEqual({
                width: size.contentWidth,
                height: size.contentHeight,
            });
        } finally {
            await closeElectronApp(app);
        }
    }
});
