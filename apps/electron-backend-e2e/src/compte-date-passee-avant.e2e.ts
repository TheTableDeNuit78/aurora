import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    resetMockServers,
    test,
} from './electron-test-fixtures';
import { openBarTab } from './workspace-bar.helpers';

test('an accepted account past its date, as the old code tells it', async ({
    dataDir,
    request,
}, testInfo) => {
    test.setTimeout(120000);
    await resetMockServers(request, ['xtream']);
    const app = await launchElectronApp(dataDir);

    try {
        const page = app.mainWindow;
        await addXtreamPortal(page, {
            name: 'Overdue Xtream Portal',
            password: 'overdue',
            username: 'overdue',
        });
        await expect(
            page.locator('.xtream-content-gate .error-view__title')
        ).toHaveText('Account expired', { timeout: 20000 });
        await page.screenshot({
            path: testInfo.outputPath('compte-avant-films.png'),
        });
        await openBarTab(page, 'Sources');
        await page.waitForURL(/\/workspace\/sources$/);
        await expect(page.getByTestId('account-big')).toHaveText('Expired.', {
            timeout: 20000,
        });
        // The page slides in: the first take (run 52209829823) was half way.
        await page.waitForTimeout(2000);
        await page.screenshot({
            path: testInfo.outputPath('compte-avant-comptes.png'),
        });
    } finally {
        await closeElectronApp(app);
    }
});
