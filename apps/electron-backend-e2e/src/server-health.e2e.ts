import type { Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    openSources,
    resetMockServers,
    restartElectronApp,
    test,
    xtreamMockServer,
} from './electron-test-fixtures';
import {
    readXtreamImportState,
    xtreamPlaylistIdFromUrl,
} from './xtream-import-wait';

// 4-19 « Santé des serveurs » (Hugo: the mock-up's A on 16 Dec 2026 at 16:38,
// his go on 18 Dec at 02:09): under the Comptes cards, from two accounts, each
// account, its servers, their answer, its connections, its days left, its speed.

/** Nothing listens on the discard port: this backup stays silent. */
const DEAD_BACKUP = 'http://127.0.0.1:9';

function row(page: Page, title: string) {
    return page
        .getByTestId('server-health-row')
        .filter({ has: page.locator('.account__name', { hasText: title }) });
}

test('Sources: « Server health » under the accounts, from two of them, with a real speed measure (4-19)', async ({
    dataDir,
    request,
}, testInfo) => {
    test.setTimeout(180_000);
    await resetMockServers(request, ['xtream']);
    let app = await launchElectronApp(dataDir);
    try {
        // Its films are served by the mock server itself (96 MB each).
        await addXtreamPortal(app.mainWindow, {
            name: 'Mon abonnement',
            username: 'marketing',
            password: 'marketing',
            backupServerUrls: DEAD_BACKUP,
            contentTypes: ['movie'],
        });
        // Its films alone are imported: the shared « workspace ready » wait
        // asks for the channels and the series too, and would never end.
        await expect
            .poll(
                async () => {
                    const id = xtreamPlaylistIdFromUrl(app.mainWindow.url());
                    return id
                        ? (await readXtreamImportState(app.mainWindow, id))
                              .movie
                        : null;
                },
                { timeout: 60_000 }
            )
            .toEqual({
                status: 'completed',
                hasCategories: true,
                hasContent: true,
            });

        // One account: its poster says it all, no table.
        await openSources(app.mainWindow);
        await expect(app.mainWindow.getByTestId('account-state')).toHaveText(
            'Active',
            { timeout: 30_000 }
        );
        await expect(app.mainWindow.getByTestId('server-health')).toHaveCount(
            0
        );

        await app.mainWindow.evaluate(async (serverUrl) => {
            await window.electron.dbUpsertAppPlaylist({
                _id: 'chalet',
                title: 'Chalet',
                serverUrl,
                username: 'expired',
                password: 'expired',
                count: 0,
                importDate: '2026-01-01',
                lastUsage: '2026-01-01',
                autoRefresh: false,
            });
        }, xtreamMockServer);
        app = await restartElectronApp(app, dataDir);
        const page = app.mainWindow;
        await openSources(page);

        // Folded at first: a title, and nothing asked of the backups.
        const health = page.getByTestId('server-health');
        const toggle = page.getByTestId('server-health-toggle');
        await expect(toggle).toHaveText('Server health');
        await expect(toggle).toHaveAttribute('aria-expanded', 'false');
        await expect(page.getByTestId('server-health-row')).toHaveCount(0);

        await toggle.click();
        await expect(toggle).toHaveAttribute('aria-expanded', 'true');
        await expect(page.getByTestId('server-health-tested')).toHaveText(
            'tested just now',
            { timeout: 30_000 }
        );

        // The one that goes wrong first, and why in plain words.
        await expect(page.locator('.health .account__name')).toHaveText([
            'Chalet',
            'Mon abonnement',
        ]);
        await expect(
            row(page, 'Chalet').getByTestId('server-health-cause')
        ).toHaveText('subscription over: the server refuses the account');
        await expect(row(page, 'Chalet')).toContainText('Expired');
        await expect(
            row(page, 'Chalet').getByTestId('server-health-speed')
        ).toHaveText('—');

        const mine = row(page, 'Mon abonnement');
        await expect(mine).toContainText('main');
        await expect(mine).toContainText('the backup does not answer');
        await expect(mine).toContainText(/\d+ ms/u);
        await expect(mine).toContainText('1 / 2');
        await expect(mine).toContainText(/\d+ days/u);

        // The real handler reads a film of the account's own catalogue:
        // nothing was ever downloaded on this profile.
        const speed = mine.getByTestId('server-health-speed');
        await expect(speed).toHaveText('Measure');
        await health.screenshot({
            path: testInfo.outputPath('sante-serveurs.png'),
        });
        await speed.getByRole('button').click();
        await expect(speed).toHaveText(/^\s*\d[\d.,]* [KM]B\/s\s*$/u, {
            timeout: 30_000,
        });
        await page.screenshot({
            path: testInfo.outputPath('comptes-sante-mesuree.png'),
        });

        // Open stays open, on this device, until he folds it.
        await page.getByTestId('bar-tab-movies').click();
        await expect(health).toHaveCount(0);
        await openSources(page);
        await expect(toggle).toHaveAttribute('aria-expanded', 'true');
        await toggle.click();
        await expect(page.getByTestId('server-health-row')).toHaveCount(0);
    } finally {
        await closeElectronApp(app);
    }
});
