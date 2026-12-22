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

// ---------------------------------------------------------------------------
// The Home rails' arrows (V, Hugo, 18 Nov 2026 at 14:04: « réduire au
// maximum, sans régression »). A rail no longer reads its track while the
// page renders — that forced a layout per rail, 4.67 of the Home's 29.4 ms —
// but on the ResizeObserver's first notice, after the browser's own layout.
// In a real Chromium, an overflowing rail must still arm « Scroll right » on
// its own, show it on hover, and arm « Scroll left » once scrolled.
// ---------------------------------------------------------------------------

const rail = 'dashboard-xtream-recently-added-rail';

test("@electron a Home rail arms its arrows from the observer's first notice", async ({
    dataDir,
    request,
}) => {
    test.setTimeout(120_000);
    await resetMockServers(request, ['xtream']);
    const app = await launchElectronApp(dataDir);
    const page = app.mainWindow;
    try {
        await page.setViewportSize({ width: 1600, height: 900 });
        await addXtreamPortal(page);
        await waitForXtreamWorkspaceReady(page);
        await goToDashboard(page);
        const section = page.getByTestId(rail);
        const track = page.getByTestId(`${rail}-track`);
        await expect(track.getByTestId(`${rail}-card-link`).nth(5)).toBeVisible(
            { timeout: 30_000 }
        );

        // The proof is not empty: the rail overflows, at its start.
        const overflow = await track.evaluate((element) => ({
            hidden: element.scrollWidth - element.clientWidth,
            left: element.scrollLeft,
        }));
        expect(overflow.hidden).toBeGreaterThan(4);
        expect(overflow.left).toBeLessThanOrEqual(4);

        const right = section.locator('.rail__chev--right');
        const left = section.locator('.rail__chev--left');
        // Armed with no scroll and no hover, the left one not.
        await expect(right).toHaveClass(/rail__chev--visible/);
        await expect(left).not.toHaveClass(/rail__chev--visible/);

        // Shown on hover, as before.
        await section.hover();
        await expect
            .poll(() =>
                right.evaluate((button) => getComputedStyle(button).opacity)
            )
            .toBe('1');
        await page.screenshot({
            path: test.info().outputPath('accueil-rangee-fleches.png'),
        });

        // A click scrolls the track; the left arrow is armed then.
        await right.click();
        await expect
            .poll(() => track.evaluate((element) => element.scrollLeft))
            .toBeGreaterThan(4);
        await expect(left).toHaveClass(/rail__chev--visible/);
    } finally {
        await closeElectronApp(app);
    }
});
