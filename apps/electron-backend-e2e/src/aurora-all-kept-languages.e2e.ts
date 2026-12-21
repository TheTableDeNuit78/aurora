import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    openWorkspaceSection,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';

/**
 * C126 a (Hugo, 24 Nov 2026 at 19:14): in « Categories to show », « All »
 * checks the kept languages only. With "Show French content only" on (the
 * default), a category of another language stays hidden, and « All » says
 * so; its own box still shows it by hand (C40 B). The `ecoute` account's
 * films: « VOD - ACTION », then « VOD - DOCUMENTAIRE [NL] », hidden for its
 * language (`apps/xtream-mock-server/src/app/scenario-fixtures.ts`).
 */
test.describe('Electron Xtream: « All » leaves the other languages hidden', () => {
    test('checks the kept categories only, says so, and the Dutch one shows by hand', async ({
        dataDir,
        request,
    }) => {
        test.slow();
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        try {
            await addXtreamPortal(page, {
                username: 'ecoute',
                password: 'ecoute',
            });
            await waitForXtreamWorkspaceReady(page);
            await openWorkspaceSection(page, 'Movies');
            await page.getByTestId('catalog-manage-categories').click();
            const dialog = page.locator('mat-dialog-container').last();
            const box = (name: string) =>
                dialog
                    .locator('.category-item', { hasText: name })
                    .locator('mat-checkbox input');
            const action = box('VOD - ACTION');
            const dutch = box('VOD - DOCUMENTAIRE [NL]');
            const [all, none] = [0, 1].map((index) =>
                dialog.locator('.bulk-actions button').nth(index)
            );
            await expect(action).toBeChecked({ timeout: 15_000 });
            await expect(dutch).not.toBeChecked();

            // Every kept category is shown: « All » has nothing to check.
            await expect(all).toBeDisabled();
            await expect(all).toHaveAttribute(
                'title',
                'Select all, except other languages'
            );

            // « None », then « All »: the Dutch one stays hidden.
            await none.click();
            await expect(action).not.toBeChecked();
            await all.click();
            await expect(action).toBeChecked();
            await expect(dutch).not.toBeChecked();
            await expect(all).toBeDisabled();

            // By hand, it shows anyway (C40 B).
            await dutch.check();
            await expect(dutch).toBeChecked();
            await expect(dialog.locator('.selection-info')).toHaveText(
                /2\s*\/\s*2/
            );
            // The capture once the tick is drawn, not mid-animation.
            const tick = dialog
                .locator('.category-item', {
                    hasText: 'VOD - DOCUMENTAIRE [NL]',
                })
                .locator('.mdc-checkbox__checkmark');
            await expect
                .poll(() =>
                    tick.evaluate(
                        (element) => getComputedStyle(element).opacity
                    )
                )
                .toBe('1');
            await page.screenshot({
                path: test.info().outputPath('tout-sauf-autres-langues.png'),
            });
        } finally {
            await closeElectronApp(app);
        }
    });
});
