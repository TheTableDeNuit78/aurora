import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    closeElectronApp,
    expect,
    launchElectronApp,
    LaunchedElectronApp,
    openSources,
    test,
} from './electron-test-fixtures';

/**
 * The page's size as it is drawn: the window's content width over the CSS
 * pixels the page sees. `getZoomLevel()` can disagree with the screen under
 * file:// (Chromium keys zoom by full URL there).
 */
async function renderedZoomFactor(app: LaunchedElectronApp): Promise<number> {
    const contentWidth = await app.electronApp.evaluate(
        ({ BrowserWindow }) =>
            BrowserWindow.getAllWindows()[0].getContentSize()[0]
    );
    return (
        contentWidth / (await app.mainWindow.evaluate(() => window.innerWidth))
    );
}

/**
 * The key as Windows sends it: through the main process, so the menu's own
 * keys would see it too (Playwright's keyboard never reaches the menu).
 */
async function pressWithControl(
    app: LaunchedElectronApp,
    keyCode: string
): Promise<void> {
    await app.electronApp.evaluate(({ BrowserWindow }, code) => {
        const { webContents } = BrowserWindow.getAllWindows()[0];
        for (const type of ['keyDown', 'keyUp'] as const) {
            webContents.sendInputEvent({
                type,
                keyCode: code,
                modifiers: ['control'],
            });
        }
    }, keyCode);
}

// The app's zoom left (Hugo, 18 Dec 2026 at 23:19: « le zoom de l'app »).
test('@electron @window ne zoome plus : ni par les touches, ni par un niveau gardé d’avant', async ({
    dataDir,
}) => {
    let app = await launchElectronApp(dataDir);
    try {
        await openSources(app.mainWindow);
        for (const key of ['=', 'Plus', '-', 'numadd', 'numsub']) {
            await pressWithControl(app, key);
            await app.mainWindow.keyboard.press(
                key === '-' || key === 'numsub'
                    ? 'Control+Minus'
                    : 'Control+Equal'
            );
            await app.mainWindow.waitForTimeout(100);
            expect(await renderedZoomFactor(app), key).toBeCloseTo(1, 2);
        }
    } finally {
        await closeElectronApp(app);
    }
    // An Aurora of before kept its level here: 2 is 144 %.
    const file = join(dataDir, 'config', 'config.json');
    const config = JSON.parse(readFileSync(file, 'utf8'));
    writeFileSync(file, JSON.stringify({ ...config, ZOOM_LEVEL: 2 }));
    app = await launchElectronApp(dataDir);
    try {
        await openSources(app.mainWindow);
        await app.mainWindow.waitForTimeout(500);
        expect(await renderedZoomFactor(app)).toBeCloseTo(1, 2);
        // And the level leaves the file with the other keys of before.
        await expect
            .poll(() => 'ZOOM_LEVEL' in JSON.parse(readFileSync(file, 'utf8')))
            .toBe(false);
    } finally {
        await closeElectronApp(app);
    }
});
