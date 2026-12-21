import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
    closeElectronApp,
    expect,
    launchElectronApp,
    LaunchedElectronApp,
    openSettings,
    openSettingsSection,
    test,
} from './electron-test-fixtures';

// Hugo's choice C50 A (17 Nov 2026 at 17:40): the window has Windows' own
// title bar, its buttons and its frame, dark with the default theme, as the
// old Aurora; IPTVnator's drawn buttons are gone and its « ≡ » menu is the
// last line of « ⋯ ».
test.describe("Windows' own title bar", () => {
    const nativeThemeSource = (app: LaunchedElectronApp) =>
        app.electronApp.evaluate(({ nativeTheme }) => ({
            source: nativeTheme.themeSource,
            dark: nativeTheme.shouldUseDarkColors,
        }));

    test('@electron draws the native bar in the theme mode, kept for the next start', async ({
        dataDir,
    }) => {
        let app = await launchElectronApp(dataDir);

        try {
            const page = app.mainWindow;
            await expect(page.locator('.app-rail')).toBeVisible();
            await expect(page.locator('app-window-controls')).toHaveCount(0);
            await expect(page.locator('body')).not.toHaveClass(
                /frameless-platform/
            );

            // The frame and its title bar sit outside the page.
            const frame = await app.electronApp.evaluate(
                ({ BrowserWindow }) => {
                    const window = BrowserWindow.getAllWindows()[0];
                    return {
                        outer: window.getBounds().height,
                        content: window.getContentBounds().height,
                        title: window.getTitle(),
                    };
                }
            );
            expect(frame.outer).toBeGreaterThan(frame.content);
            expect(frame.title).toBe('Aurora');

            // No « Fichier Édition Affichage Fenêtre » bar under the title
            // bar, and Alt does not bring it back (Hugo, 17 Nov 2026 at
            // 20:23: « le sup je le veux pas »); the menu itself stays set.
            expect(
                await app.electronApp.evaluate(({ BrowserWindow }) => {
                    const window = BrowserWindow.getAllWindows()[0];
                    return {
                        visible: window.isMenuBarVisible(),
                        autoHide: window.isMenuBarAutoHide(),
                    };
                })
            ).toEqual({ visible: false, autoHide: false });

            // The default theme, Aurora, is dark: so is the bar.
            await expect
                .poll(() => nativeThemeSource(app))
                .toEqual({ source: 'dark', dark: true });

            // IPTVnator's application menu left « ⋯ » with R3 (« Ouvrir le
            // menu », Hugo, 29 Nov 2026 at 20:15); the native menu stays, for
            // its shortcuts. Before an account nothing is under « ⋯ »: it is
            // not drawn.
            await expect(page.getByTestId('bar-settings')).toBeVisible();
            await expect(page.getByTestId('rail-more')).toBeHidden();
            await expect(page.getByTestId('rail-more-app-menu')).toHaveCount(0);
            expect(
                await app.electronApp.evaluate(
                    ({ Menu }) => Menu.getApplicationMenu() !== null
                )
            ).toBe(true);

            // Aurora is the only theme (C99 A, Hugo, 20 Nov 2026 at 20:49):
            // Settings offer none to turn the bar light.
            await openSettings(page);
            await openSettingsSection(page, 'appearance');
            await expect(page.getByTestId('select-cover-size')).toBeVisible();
            await expect(page.getByTestId('select-theme')).toHaveCount(0);
            await closeElectronApp(app);

            // A profile whose bar was light before C99 A (the light theme
            // chosen then) starts dark again: the page asks for Aurora's.
            const config = join(dataDir, 'config', 'config.json');
            await writeFile(
                config,
                JSON.stringify({
                    ...JSON.parse(await readFile(config, 'utf8')),
                    NATIVE_THEME_MODE: 'light',
                })
            );
            app = await launchElectronApp(dataDir);
            await expect
                .poll(() => nativeThemeSource(app))
                .toEqual({ source: 'dark', dark: true });
            await expect
                .poll(
                    async () =>
                        JSON.parse(await readFile(config, 'utf8'))
                            .NATIVE_THEME_MODE
                )
                .toBe('dark');
        } finally {
            await closeElectronApp(app);
        }
    });
});
