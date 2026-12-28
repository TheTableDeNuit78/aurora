import {
    closeElectronApp,
    expect,
    launchElectronApp,
    openSettings,
    openSettingsSection,
    saveSettings,
    test,
} from './electron-test-fixtures';

/** The picture of DEFAUT-FIREBASE-A-JOUR-APRES-REFUS-F1: never committed. */
test('the Firebase card after a send Firebase refused', async ({ dataDir }) => {
    const app = await launchElectronApp(dataDir);
    try {
        await app.electronApp.evaluate(({ ipcMain }) => {
            const status = {
                configured: true,
                state: 'ready',
                lastSuccessAt: new Date(2026, 11, 28, 14, 5).getTime(),
                lastError: 'quota',
                apiKey: 'cle-essai',
                databaseUrl: 'https://essai.firebasedatabase.app',
                email: 'essai@exemple.fr',
            };
            ipcMain.removeHandler('FIREBASE_BACKUP:STATUS');
            ipcMain.handle('FIREBASE_BACKUP:STATUS', () => status);
        });
        const page = app.mainWindow;
        await openSettings(page);
        await page.getByTestId('select-language').click();
        await page.getByTestId('fr').click();
        await saveSettings(page);
        await openSettingsSection(page, 'backup');
        const card = page.locator('#firebase-backup');
        await expect(card.locator('[data-test="last-success"]')).toBeVisible();
        // The « saved » message must not sit on the picture.
        await expect(page.locator('.mat-mdc-snack-bar-container')).toHaveCount(
            0,
            { timeout: 15000 }
        );
        await page.mouse.move(1, 1);
        await card.screenshot({
            path: test.info().outputPath('firebase-refus.png'),
        });
        await expect(card.locator('[data-test="state"]')).toContainText(
            /Envoi raté/,
            { timeout: 2000 }
        );
    } finally {
        await closeElectronApp(app);
    }
});
