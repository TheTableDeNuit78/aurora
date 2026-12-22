import { Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    goToDashboard,
    launchElectronApp,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';

/** Index of the dot marked `aria-current`, i.e. the slide on screen. */
async function activeDotIndex(page: Page): Promise<number> {
    return page
        .getByTestId('dashboard-hero-dot')
        .evaluateAll((dots) =>
            dots.findIndex((dot) => dot.getAttribute('aria-current') === 'true')
        );
}

// D2 (Hugo, 18 Nov 2026 at 14:17): « quand l'app est en arriere plan ou
// autre la barre dans la vitrine se bloque ». Alt+Tab: the Alt key reaches
// the page, another window takes the focus; on return the window gives the
// focus back to the dot that was clicked. That focus is restored, not a
// keyboard user arriving: the showcase must keep rotating.
test.describe('Dashboard hero after a window switch', () => {
    test('keeps rotating when Alt+Tab brings the focus back to a clicked dot', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(180_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;

        try {
            await addXtreamPortal(page);
            await waitForXtreamWorkspaceReady(page);
            await goToDashboard(page);

            const hero = page.getByTestId('dashboard-hero');
            await expect(hero).toBeVisible();
            const dots = page.getByTestId('dashboard-hero-dot');
            await expect.poll(() => dots.count()).toBeGreaterThanOrEqual(3);
            await hero.evaluate((element) =>
                (element as HTMLElement).style.setProperty(
                    '--hero-rotation-ms',
                    '600ms'
                )
            );

            // The window's real focus, not the one Playwright emulates.
            const cdp = await page.context().newCDPSession(page);
            await cdp.send('Emulation.setFocusEmulationEnabled', {
                enabled: false,
            });
            await app.electronApp.evaluate(({ BrowserWindow }) => {
                const main = BrowserWindow.getAllWindows().find((window) =>
                    window.isVisible()
                );
                (globalThis as { heroMain?: unknown }).heroMain = main;
                main?.focus();
            });
            await expect
                .poll(() => page.evaluate(() => document.hasFocus()))
                .toBe(true);

            // A click on a dot leaves the focus on it, rotating.
            const target =
                ((await activeDotIndex(page)) + 1) % (await dots.count());
            await dots.nth(target).click();
            await page.mouse.move(1, 1);
            await expect(dots.nth(target)).toBeFocused();
            await expect(hero).not.toHaveClass(/hero--paused/);

            // Alt+Tab away: Alt reaches the page, another window takes over.
            await page.keyboard.press('Alt');
            await app.electronApp.evaluate(({ BrowserWindow }) => {
                const other = new BrowserWindow({
                    width: 320,
                    height: 200,
                    skipTaskbar: true,
                });
                (globalThis as { heroOther?: unknown }).heroOther = other;
                other.focus();
            });
            await expect
                .poll(() => page.evaluate(() => document.hasFocus()))
                .toBe(false);

            // …and back: the window gives the focus back to the dot. The
            // other window goes only once the focus is back: destroyed in
            // the same call as the focus() (mid-switch), it crashed Electron
            // on Windows in 3 runs out of 15 (24 Nov 2026: exit code
            // 0xC000041D, STATUS_FATAL_USER_CALLBACK_EXCEPTION).
            await app.electronApp.evaluate(() => {
                (
                    globalThis as { heroMain?: Electron.BrowserWindow }
                ).heroMain?.focus();
            });
            await expect
                .poll(() => page.evaluate(() => document.hasFocus()))
                .toBe(true);
            await app.electronApp.evaluate(() => {
                (
                    globalThis as { heroOther?: Electron.BrowserWindow }
                ).heroOther?.destroy();
            });
            await expect(dots.nth(target)).toBeFocused();

            await expect(hero).not.toHaveClass(/hero--paused/);
            const back = await activeDotIndex(page);
            await expect
                .poll(() => activeDotIndex(page), { timeout: 3_000 })
                .not.toBe(back);
        } finally {
            await closeElectronApp(app);
        }
    });
});
