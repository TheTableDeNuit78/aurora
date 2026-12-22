import type { ElectronApplication } from '@playwright/test';
import {
    test,
    expect,
    launchElectronApp,
    closeElectronApp,
    openSettingsSection,
} from './electron-test-fixtures';

async function setSourceReadFailure(app: ElectronApplication, failed: boolean) {
    await app.evaluate(({ ipcMain }, fail) => {
        if (!fail) return;
        ipcMain.removeHandler('DB_GET_APP_PLAYLIST_METAS');
        ipcMain.handle('DB_GET_APP_PLAYLIST_METAS', () => {
            throw new Error('Synthetic source read failure');
        });
    }, failed);
}

// Aurora has no automatic updates (Hugo, 16 Nov 2026 at 23:35: « Et sup les
// maj auto aussi »): the recovery screen, the native menu and Settings ▸
// About offer no update command any more.
test('recovers settings from a failed source read, with no update command @electron @settings @persistence', async ({
    dataDir,
}) => {
    const desktop = await launchElectronApp(dataDir);
    try {
        await setSourceReadFailure(desktop.electronApp, true);
        await desktop.electronApp.evaluate(({ BrowserWindow }) =>
            BrowserWindow.getAllWindows()[0].webContents.reload()
        );
        const page = desktop.mainWindow;
        await expect(
            page.getByRole('heading', {
                name: 'Your sources could not be loaded',
            })
        ).toBeVisible();
        await expect(
            page.getByRole('button', { name: 'Open settings', exact: true })
        ).toBeVisible();
        if (process.platform !== 'darwin') {
            await desktop.electronApp.evaluate(({ Menu }) => {
                Reflect.set(globalThis, 'syntheticMenuShown', false);
                Menu.getApplicationMenu()!.once('menu-will-show', () =>
                    Reflect.set(globalThis, 'syntheticMenuShown', true)
                );
            });
            await page
                .getByRole('button', { name: 'Open menu', exact: true })
                .click();
            await expect
                .poll(() =>
                    desktop.electronApp.evaluate(() =>
                        Reflect.get(globalThis, 'syntheticMenuShown')
                    )
                )
                .toBe(true);
            await desktop.electronApp.evaluate(({ Menu }) =>
                Menu.getApplicationMenu()!.closePopup()
            );
        }
        await page.getByTestId('startup-open-settings').click();
        await expect(page.getByTestId('settings-container')).toBeVisible();
        await expect(
            page.getByTestId('settings-library-unavailable')
        ).toBeVisible();

        expect(
            await desktop.electronApp.evaluate(
                ({ Menu }) =>
                    Menu.getApplicationMenu()!.getMenuItemById(
                        'app-check-for-updates'
                    ) === null
            )
        ).toBe(true);
        // About left Aurora (Hugo, 17 Nov 2026 at 02:56): no page shows the
        // version, and no update control is left.
        await expect(page.getByTestId('settings-section-about')).toHaveCount(0);
        await expect(page.getByTestId('app-version')).toHaveCount(0);
        await expect(page.getByTestId('app-update-status-chip')).toHaveCount(0);
        await expect(page.getByTestId('app-update-check')).toHaveCount(0);
        await expect(page.getByTestId('app-update-channel')).toHaveCount(0);

        // Native commands must use the same route-safe path as the screen.
        await desktop.electronApp.evaluate(({ Menu }) => {
            Menu.getApplicationMenu()!.getMenuItemById('app-settings')!.click();
        });
        // Like the rail, the menu opens the settings' summary.
        await expect(page).toHaveURL(/\/workspace\/settings\/overview$/);
        await openSettingsSection(page, 'appearance');
        // A setting to save: the cover size, since Aurora is the only theme
        // (C99 A, Hugo, 20 Nov 2026 at 20:49).
        await page.getByTestId('cover-size-large').click();
        await page.getByTestId('save-settings').click();
        await expect(page.getByTestId('save-settings')).toBeHidden();
        await page.evaluate(() => {
            window.history.pushState({}, '', '/workspace/dashboard');
            window.dispatchEvent(new PopStateEvent('popstate'));
        });
        await expect(page.getByTestId('startup-open-settings')).toBeVisible();
        await expect(page.locator('mat-snack-bar-container')).toBeHidden();
        await page.screenshot({
            path: test.info().outputPath('recovery-large.png'),
        });
        await expect(
            page.getByRole('button', { name: 'Open settings', exact: true })
        ).toBeVisible();
        await page.getByTestId('startup-open-settings').click();
        await openSettingsSection(page, 'appearance');
        await page.getByTestId('cover-size-small').click();
        await page.getByTestId('save-settings').click();
        await expect(page.getByTestId('save-settings')).toBeHidden();
        await page.evaluate(() => {
            window.history.pushState({}, '', '/workspace/dashboard');
            window.dispatchEvent(new PopStateEvent('popstate'));
        });
        await expect(page.getByTestId('startup-open-settings')).toBeVisible();
        await expect(page.getByTestId('startup-check-updates')).toHaveCount(0);
        await expect(page.locator('mat-snack-bar-container')).toBeHidden();
        await page.screenshot({
            path: test.info().outputPath('recovery-small.png'),
        });
    } finally {
        await closeElectronApp(desktop);
    }
});

test('keeps the Recent keyboard shortcut without reloading @electron @keyboard', async ({
    dataDir,
}) => {
    const desktop = await launchElectronApp(dataDir);
    try {
        const page = desktop.mainWindow;
        const viewRoles = await desktop.electronApp.evaluate(({ Menu }) => {
            const view = Menu.getApplicationMenu()!.items.find(
                (item) => item.role?.toLowerCase() === 'viewmenu'
            );
            return view!.submenu!.items.map((item) => item.role);
        });
        expect(viewRoles).not.toContain('reload');
        expect(viewRoles).not.toContain('forcereload');
        await page.evaluate(() =>
            Reflect.set(window, 'recentShortcutDocument', true)
        );
        await page.keyboard.press(
            process.platform === 'darwin' ? 'Meta+r' : 'Control+r'
        );
        await expect(page).toHaveURL(/\/workspace\/global-recent/);
        expect(
            await page.evaluate(() =>
                Reflect.get(window, 'recentShortcutDocument')
            )
        ).toBe(true);
    } finally {
        await closeElectronApp(desktop);
    }
});
