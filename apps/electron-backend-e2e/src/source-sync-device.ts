import type { Browser } from '@playwright/test';
import { startInEnglish } from './electron-test-fixtures';

const frontendUrl = `http://localhost:${process.env['SOURCE_SYNC_WEB_PORT'] ?? '4307'}`;

/**
 * One more device on the server: a browser context of its own, so its own
 * storage, its own choices and its own copy of what the server keeps. The PC
 * app no longer links to a server (C572 A): two devices are two web pages.
 */
export async function openServerDevice(browser: Browser, apiUrl: string) {
    // A production PWA worker would bypass page.route's local media fixtures.
    const context = await browser.newContext({ serviceWorkers: 'block' });
    await context.addInitScript(startInEnglish);
    await context.route('**/assets/app-config.js', (route) =>
        route.fulfill({
            contentType: 'application/javascript',
            body: `window.__IPTVNATOR_CONFIG__ = ${JSON.stringify({ BACKEND_URL: apiUrl })};`,
        })
    );
    const open = async () => {
        const page = await context.newPage();
        await page.goto(`${frontendUrl}/workspace/sources`);
        return page;
    };
    let page = await open();
    return {
        /** The page that device shows now. */
        get page() {
            return page;
        },
        /** Closes the app there, then opens it again on the same storage. */
        async reopen() {
            await page.close();
            page = await open();
            return page;
        },
        close: () => context.close(),
    };
}

export type ServerDevice = Awaited<ReturnType<typeof openServerDevice>>;
