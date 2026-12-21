import type { Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';

// C114 (Hugo, 24 Nov 2026 at 16:00: « Oui »): the old Aurora drew one
// scrollbar on every page (`styles.css:423-445`, D566) — 16px. The home page,
// Films, Series, Live, the sheets and the actor already had it; every other
// page had the app-wide 6px bar or the shared thin one (`.app-scrollbar`).
// Only Settings scrolls in the shell; each other page in a box of its own.
// Each box is made to show its bar (`overflow-y: scroll`) and the width the
// bar takes is read, after a capture of the page as it is.

/** Moves the renderer to a workspace route, its query kept. */
async function goTo(page: Page, route: string): Promise<void> {
    const [path, query = ''] = route.split('?');
    const target = await page.evaluate(
        ({ path, query }) => {
            const url = new URL(window.location.href);
            const at = url.pathname.lastIndexOf('/workspace');
            const root =
                at >= 0
                    ? url.pathname.slice(0, at)
                    : url.pathname.replace(/\/$/, '');
            url.pathname = `${root}${path}`;
            url.search = query ? `?${query}` : '';
            url.hash = '';
            window.history.pushState(null, '', url);
            window.dispatchEvent(new PopStateEvent('popstate'));
            return url.pathname;
        },
        { path, query }
    );
    await page.waitForURL((url) => url.pathname === target);
}

/**
 * The width the first visible box of `selectors` gives its vertical bar
 * once it shows one, and which box it was.
 */
async function barOf(
    page: Page,
    selectors: readonly string[]
): Promise<{ selector: string; width: number; raw: string }> {
    await expect(page.locator(selectors.join(', ')).first()).toBeVisible({
        timeout: 20_000,
    });
    for (const selector of selectors) {
        const box = page.locator(selector).first();
        if (!(await box.isVisible())) continue;
        const readOnce = () =>
            box.evaluate((element: HTMLElement) => {
                const before = element.style.overflowY;
                element.style.overflowY = 'scroll';
                const style = getComputedStyle(element);
                const values = {
                    offset: element.offsetWidth,
                    client: element.clientWidth,
                    left: style.borderLeftWidth,
                    right: style.borderRightWidth,
                    connected: element.isConnected,
                };
                element.style.overflowY = before;
                return values;
            });
        // A page that redraws its box as its data lands (the history, seen
        // on 25 Nov 2026 at 04:11: NaN twice) is read again once settled.
        let read = await readOnce();
        for (let tries = 0; tries < 10; tries++) {
            if (read.connected && read.left !== '' && read.right !== '') break;
            await page.waitForTimeout(200);
            read = await readOnce();
        }
        const width =
            read.offset -
            read.client -
            parseFloat(read.left) -
            parseFloat(read.right);
        return { selector, width, raw: JSON.stringify(read) };
    }
    throw new Error(`none visible: ${selectors.join(', ')}`);
}

test('@electron @aurora every other page has the old page’s scrollbar, 16px (C114)', async ({
    dataDir,
    request,
}) => {
    test.setTimeout(240_000);
    await resetMockServers(request, ['xtream']);
    const app = await launchElectronApp(dataDir);
    const page = app.mainWindow;
    const measured: string[] = [];
    /** The page as it is now: its capture, then its bar. */
    const measure = async (name: string, selectors: readonly string[]) => {
        const bar = await barOf(page, selectors);
        await page.mouse.move(1, 1);
        await page.screenshot({
            path: test.info().outputPath(`${name}.png`),
        });
        measured.push(`${name}: ${bar.selector} → ${bar.width}px`);
        // Soft: every page is read in one run, before as after.
        expect.soft(bar.width, `${name} (${bar.selector}) ${bar.raw}`).toBe(16);
    };
    const check = async (
        name: string,
        route: string,
        selectors: readonly string[]
    ) => {
        await goTo(page, route);
        await measure(name, selectors);
    };
    try {
        await page.setViewportSize({ width: 1600, height: 900 });
        // `marketing`: the mock's own catalogue, 50 dated films.
        await addXtreamPortal(page, {
            username: 'marketing',
            password: 'marketing',
        });
        await waitForXtreamWorkspaceReady(page);
        const account = /\/workspace\/xtreams\/[^/]+/.exec(
            new URL(page.url()).pathname
        )?.[0];
        expect(account).toBeTruthy();

        await check('settings', '/workspace/settings/general', [
            'main.workspace-content',
        ]);
        await check('accounts', '/workspace/sources', [
            '.sources-page--poster',
            '.sources-page .sources-content',
        ]);
        await check('favourites-empty', '/workspace/global-favorites', [
            '.fav-empty',
        ]);
        await check('downloads', '/workspace/downloads', [
            'main.downloads__content',
        ]);
        // C205 b, C215 a: the Library page is the « Sur le disque » tab.
        await check('downloads-disk', '/workspace/downloads?view=disk', [
            '.downloads-disk__content',
        ]);
        await check('search', `${account}/search`, ['app-search-results']);

        // A film and a channel starred, a film watched: the database, as
        // `aurora-history-look` and `aurora-home-category-language` seed it.
        const playlistId = decodeURIComponent(
            (account as string).split('/').pop() as string
        );
        await page.evaluate(async (id) => {
            const [film] = await window.electron.dbGetContent(id, 'movie');
            const [channel] = await window.electron.dbGetContent(id, 'live');
            await window.electron.dbAddFavorite(film.id, id);
            await window.electron.dbAddFavorite(channel.id, id);
            await window.electron.dbAddRecentItem(film.id, id);
        }, playlistId);

        await check('favourites', '/workspace/global-favorites', [
            'app-unified-favorites-families',
        ]);
        // The films alone (a grid), then the channels alone (a list).
        await page.locator('.fav-pill[data-pill="movie"]').click();
        await measure('favourites-films', [
            'app-unified-grid-tab .grid-container',
        ]);
        await page.locator('.fav-pill[data-pill="live"]').click();
        await measure('favourites-live', [
            'app-global-favorites-list div.nav-list',
        ]);
        // Its rows, not the skeleton drawn while they load (same element).
        await check('history', '/workspace/global-recent', [
            'app-unified-history-days:has(li.hist-row)',
        ]);
    } finally {
        test.info().annotations.push({
            type: 'measured',
            description: measured.join(' ; '),
        });
        await closeElectronApp(app);
    }
});
