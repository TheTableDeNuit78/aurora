import {
    closeElectronApp,
    expect,
    launchElectronApp,
    openSettings,
    openSettingsSection,
    test,
} from './electron-test-fixtures';

// Aurora is the app's only theme (C99 A, Hugo, 20 Nov 2026 at 20:49): the
// kit is checked on it, where IPTVnator checked its Light and Dark.
for (const theme of ['Aurora'] as const) {
    test(`@settings @electron ${theme} desktop settings actions use shared kit roles`, async ({
        dataDir,
    }) => {
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        try {
            await openSettings(page);
            await openSettingsSection(page, 'appearance');
            await expect(page.locator('body')).toHaveAttribute(
                'data-app-theme',
                theme.toLowerCase()
            );
            await expect(page.getByTestId('select-theme')).toHaveCount(0);
            // About had IPTVnator's update buttons; Aurora has no automatic
            // updates (Hugo #434) and no About page any more (17 Nov 2026 at
            // 02:56), so the shared kit is checked on EPG only.
            await expect(
                page.getByTestId('settings-section-about')
            ).toHaveCount(0);
            await expect(page.getByTestId('app-update-check')).toHaveCount(0);

            await openSettingsSection(page, 'epg');
            const add = page.getByRole('button', {
                name: 'Add EPG source',
                exact: true,
            });
            await expect(add).toHaveCSS('border-top-left-radius', '10px');
            await add.click();
            await expect(add).toHaveCSS('border-top-style', 'none');
            const browse = page.getByRole('button', {
                name: 'Choose a local XMLTV file…',
                exact: true,
            });
            await expect(browse).toHaveCSS('height', '32px');
            await expect(browse).toHaveCSS('border-top-left-radius', '8px');
            await expect(
                page.getByRole('button', { name: 'Refresh EPG', exact: true })
            ).toBeDisabled();
        } finally {
            await closeElectronApp(app);
        }
    });
}
