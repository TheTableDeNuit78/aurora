import {
    closeElectronApp,
    expect,
    launchElectronApp,
    test,
} from './electron-test-fixtures';
import { measureBackdropTextContrast } from './theme-contrast';

/**
 * measureBackdropTextContrast on a text past the bottom of the window
 * (3R-E2E-CONTRASTE-TEXTE-HORS-FENETRE-F2). os-color-scheme measures the
 * restore hint under the welcome form; in the 1008×681 view a switched-off
 * screen left (14 Dec 2026) it sat below the window, and Playwright failed
 * with « Clipped area is either empty or outside the resulting image ». A
 * text the page can scroll to is now scrolled in and measured; one it can
 * never reach fails with its box and the window's size.
 */
test('@electron the backdrop contrast scrolls a text into view, and names one that stays outside', async ({
    dataDir,
}) => {
    const app = await launchElectronApp(dataDir);
    const page = app.mainWindow;
    try {
        await page.setContent(`
            <style>
                html, body { margin: 0; background: #000; }
                p { margin: 0; font: 20px/28px sans-serif; color: #fff; }
            </style>
            <div style="height: 3000px"></div>
            <p id="below">Tu réinstalles Aurora ?</p>
            <p id="pinned" style="position: fixed; left: 0; top: 5000px">
                Hors de portée
            </p>
        `);
        // The text really starts below the window.
        expect(
            await page
                .locator('#below')
                .evaluate(
                    (element) =>
                        element.getBoundingClientRect().top - window.innerHeight
                )
        ).toBeGreaterThan(0);

        // White letters on black: 21 behind every hidden letter.
        expect(
            await measureBackdropTextContrast(page, page.locator('#below'))
        ).toBeCloseTo(21, 1);
        // Measured where a reader sees it: inside the window now.
        expect(
            await page
                .locator('#below')
                .evaluate(
                    (element) =>
                        element.getBoundingClientRect().bottom <=
                        window.innerHeight
                )
        ).toBe(true);

        // A fixed text below the window never scrolls in: the error names it.
        await expect(
            measureBackdropTextContrast(page, page.locator('#pinned'))
        ).rejects.toThrow(
            /no line of the text is in the window, even scrolled into view \(its box at 0,5000, \d+×\d+; the window \d+×\d+\)/
        );
    } finally {
        await closeElectronApp(app);
    }
});
