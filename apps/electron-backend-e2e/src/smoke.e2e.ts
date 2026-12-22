import {
    closeElectronApp,
    expect,
    launchElectronApp,
    test,
    waitForAppReady,
} from './electron-test-fixtures';
import {
    expectRendererReloadedOnRoute,
    reloadFromMainProcess,
} from './renderer-reload.support';

test.describe('Electron App Smoke Test', () => {
    test('@critical @electron eager player rollback starts from the packaged file origin', async ({
        dataDir,
    }) => {
        const app = await launchElectronApp(dataDir);
        try {
            expect(new URL(app.mainWindow.url()).protocol).toBe('file:');
            await app.mainWindow.evaluate(() => {
                localStorage.setItem('iptvnator.eagerPlayerLoading', '1');
            });
            await reloadFromMainProcess(app);
            await expectRendererReloadedOnRoute(
                app.mainWindow,
                /\/workspace\/dashboard$/
            );
            await waitForAppReady(app.mainWindow);
            // The bar is drawn again: its Home tab, greyed while there is no
            // account yet (3B-BIENVENUE-MAQUETTE).
            const home = app.mainWindow.getByTestId('bar-tab-home');
            await expect(home).toHaveText('Dashboard');
            await expect(home).toHaveAttribute('aria-disabled', 'true');
        } finally {
            await closeElectronApp(app);
        }
    });

    test('@critical @electron app should start and display the dashboard', async ({
        dataDir,
    }) => {
        const app = await launchElectronApp(dataDir);

        try {
            await expect
                .poll(async () => app.mainWindow.title())
                .toContain('Aurora');
            // No account yet (3B-BIENVENUE-MAQUETTE): the Home tab is shown,
            // greyed, not a link; « Aurora » is the way home.
            const home = app.mainWindow.getByTestId('bar-tab-home');
            await expect(home).toBeVisible();
            await expect(home).toHaveText('Dashboard');
            await expect(home).toHaveAttribute('aria-disabled', 'true');
            await expect(home).not.toHaveAttribute('href', /./);
            // Over file:// the router writes the packaged path in front.
            await expect(
                app.mainWindow.getByTestId('bar-brand')
            ).toHaveAttribute('href', /\/workspace\/dashboard$/);
            await expect(
                app.mainWindow.getByRole('link', { name: 'Open settings' })
            ).toBeVisible();
        } finally {
            await closeElectronApp(app);
        }
    });

    // The suite's English expectations rest on the E2E main loader: if its
    // preload stops running, this is the one clear failure.
    test('@critical @electron a new E2E profile starts in English, the language these tests expect', async ({
        dataDir,
    }) => {
        const app = await launchElectronApp(dataDir);

        try {
            await expect(app.mainWindow.locator('html')).toHaveAttribute(
                'lang',
                'en'
            );
            expect(
                await app.mainWindow.evaluate(() =>
                    localStorage.getItem('iptvnator:preferred-language')
                )
            ).toBe('en');
        } finally {
            await closeElectronApp(app);
        }
    });

    test('@critical @electron a first start opens in French, as Aurora ships', async ({
        dataDir,
    }) => {
        // Choice C33 A (Hugo, 16 Nov 2026): French from the first frame.
        const app = await launchElectronApp(dataDir, {
            env: { IPTVNATOR_E2E_APP_LANGUAGE: 'app-default' },
        });

        try {
            await expect(app.mainWindow.locator('html')).toHaveAttribute(
                'lang',
                'fr'
            );
            // The old Aurora's bar calls the dashboard "Accueil" (greyed
            // without an account, 3B-BIENVENUE-MAQUETTE).
            await expect(
                app.mainWindow
                    .locator('nav.rail-scroller')
                    .getByTestId('bar-tab-home')
            ).toHaveText('Accueil');
        } finally {
            await closeElectronApp(app);
        }
    });

    test('@critical @electron app should expose the expected main window properties', async ({
        dataDir,
    }) => {
        const app = await launchElectronApp(dataDir);

        try {
            const isVisible = await app.electronApp.evaluate(
                async ({ BrowserWindow }) => {
                    const mainWindow = BrowserWindow.getAllWindows()[0];
                    return mainWindow ? mainWindow.isVisible() : false;
                }
            );

            expect(isVisible).toBe(true);

            const bounds = await app.electronApp.evaluate(
                async ({ BrowserWindow }) => {
                    const mainWindow = BrowserWindow.getAllWindows()[0];
                    return mainWindow ? mainWindow.getBounds() : null;
                }
            );

            expect(bounds).not.toBeNull();
            expect(bounds?.width).toBeGreaterThan(800);
            expect(bounds?.height).toBeGreaterThan(600);
        } finally {
            await closeElectronApp(app);
        }
    });

    test('@critical @electron app should render workspace content', async ({
        dataDir,
    }) => {
        const app = await launchElectronApp(dataDir);

        try {
            // The bar is there: its "More" holds the add-a-source entry.
            await expect(
                app.mainWindow.locator('[data-test-id="rail-more"]')
            ).toBeVisible();

            const modifier = process.platform === 'darwin' ? 'Meta' : 'Control';
            await app.mainWindow.locator('body').focus();
            await app.mainWindow.keyboard.press(`${modifier}+K`);
            await expect(
                app.mainWindow.locator(
                    'mat-dialog-container app-workspace-command-palette'
                )
            ).toBeVisible();
        } finally {
            await closeElectronApp(app);
        }
    });
});
