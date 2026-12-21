import type { Page } from '@playwright/test';
import {
    addStalkerPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    resetMockServers,
    test,
    waitForStalkerCatalog,
} from './electron-test-fixtures';

// 1-e (window 1, 27 Nov 2026): the search page of a Stalker portal has the
// old page's 16px bar since 4.5 (C114, `stalker-search.component.scss`), kept
// until now by its spec only — aurora-pages-scrollbar.e2e.ts measures every
// other page. The page scrolls in its own host. The app's root box keeps the
// app-wide 6px rule: measured beside it, it shows the reading tells the two
// apart.

/** The width the first `selector` gives its vertical bar, made to show. */
async function barOf(page: Page, selector: string): Promise<string> {
    const box = page.locator(selector).first();
    await expect(box).toBeAttached({ timeout: 20_000 });
    return box.evaluate((element: HTMLElement) => {
        const before = element.style.overflowY;
        element.style.overflowY = 'scroll';
        const style = getComputedStyle(element);
        const width =
            element.offsetWidth -
            element.clientWidth -
            parseFloat(style.borderLeftWidth) -
            parseFloat(style.borderRightWidth);
        element.style.overflowY = before;
        return `${width}`;
    });
}

test('@electron @aurora @stalker the search page of a Stalker portal has the 16px bar (1-e)', async ({
    dataDir,
    request,
}) => {
    await resetMockServers(request, ['stalker']);
    const app = await launchElectronApp(dataDir);
    const page = app.mainWindow;
    try {
        await page.setViewportSize({ width: 1600, height: 900 });
        await addStalkerPortal(page);
        await waitForStalkerCatalog(page);
        // The portal's own search page, as its route names it.
        await page.evaluate(() => {
            const url = new URL(window.location.href);
            const account = /\/workspace\/stalker\/[^/]+/.exec(url.pathname);
            if (!account) throw new Error(`not on a portal: ${url.pathname}`);
            url.pathname = `${url.pathname.slice(0, account.index)}${account[0]}/search`;
            url.search = '';
            window.history.pushState(null, '', url);
            window.dispatchEvent(new PopStateEvent('popstate'));
        });
        await expect(page.locator('app-stalker-search')).toBeVisible({
            timeout: 20_000,
        });

        const search = await barOf(page, 'app-stalker-search');
        const witness = await barOf(page, 'div.app-viewport');
        test.info().annotations.push({
            type: 'measured',
            description: `search: ${search}px ; the app's root box: ${witness}px`,
        });
        expect.soft(search, 'the search page').toBe('16');
        expect.soft(witness, 'the app-wide rule, untouched').toBe('6');
    } finally {
        await closeElectronApp(app);
    }
});
