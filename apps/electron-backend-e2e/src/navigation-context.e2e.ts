import { createServer, type Server } from 'node:http';
import { navigationPortalResponse } from '@iptvnator/shared/testing';
import {
    addXtreamPortal,
    closeElectronApp,
    deleteSource,
    expect,
    launchElectronApp,
    type LaunchedElectronApp,
    openGlobalFavorites,
    openGlobalRecent,
    openSources,
    openWorkspaceSection,
    switchUnifiedCollectionContent,
    switchUnifiedCollectionScope,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import {
    expectRendererReloadedOnRoute,
    reloadFromMainProcess,
    reloadFromRenderer,
} from './renderer-reload.support';
import { openAccountByTitle } from './support/open-active-account';

let server: Server;
let serverUrl: string;
let reloadSourceUnavailable = false;

test.beforeAll(async () => {
    server = createServer((request, response) => {
        const url = new URL(request.url ?? '/', 'http://synthetic.invalid');
        if (
            reloadSourceUnavailable &&
            url.searchParams.get('username') === 'synthetic-reload'
        ) {
            response.writeHead(503).end();
            return;
        }
        const action = url.searchParams.get('action');
        if (url.searchParams.get('username') === 'synthetic-reload') {
            if (action === 'get_live_categories') {
                response.setHeader('content-type', 'application/json');
                response.end(
                    JSON.stringify([
                        { category_id: '101', category_name: 'Synthetic Live' },
                    ])
                );
                return;
            }
            if (action === 'get_live_streams') {
                response.setHeader('content-type', 'application/json');
                response.end(
                    JSON.stringify([
                        {
                            stream_id: 10001,
                            name: 'Synthetic Channel',
                            category_id: '101',
                            stream_type: 'live',
                        },
                    ])
                );
                return;
            }
        }
        response.setHeader('content-type', 'application/json');
        response.end(
            JSON.stringify(navigationPortalResponse(url.searchParams))
        );
    });
    await new Promise<void>((resolve) =>
        server.listen(0, '127.0.0.1', resolve)
    );
    const address = server.address();
    if (!address || typeof address === 'string')
        throw new Error('Fixture port missing');
    serverUrl = `http://127.0.0.1:${address.port}`;
});

test.afterAll(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
});

/**
 * The first sheet of `kind`, its address's category written as
 * `categoryIdentity` says, reloaded: « Back » leads to its owning category in
 * the same history entry, and again once the sheet is opened from there.
 */
async function reloadedDetailReturnsToItsCategory(
    app: LaunchedElectronApp,
    kind: 'vod' | 'series',
    categoryIdentity: 'catalog' | 'provider' | 'duplicate'
): Promise<void> {
    const page = app.mainWindow;
    // By its title: the grid left by the section before cannot be clicked.
    const card = page
        .locator('app-grid-list mat-card')
        .filter({ hasText: `Synthetic ${kind === 'vod' ? 'Film' : 'Series'}` })
        .first();
    await card.click();
    await expect(page).toHaveURL(new RegExp(`/${kind}/[^/]+/[^/]+$`));
    await expect(page.locator('app-portal-detail-shell h1')).toBeVisible();
    const detail = page.url();
    let parent = detail.slice(0, detail.lastIndexOf('/'));
    if (categoryIdentity !== 'catalog') {
        let categoryId = kind === 'vod' ? '201' : '301';
        if (categoryIdentity === 'duplicate') {
            const playlistId = /xtreams\/([^/]+)/.exec(detail)?.[1];
            if (!playlistId) throw new Error('Synthetic source missing');
            const { categories, unaided } = await page.evaluate(
                async ({ playlistId, kind }) => {
                    const type = kind === 'vod' ? 'movie' : 'series';
                    const xtreamId = kind === 'vod' ? 20001 : 30001;
                    const rows = await window.electron.dbGetContent(
                        playlistId,
                        type
                    );
                    const found = await window.electron.dbGetContentByXtreamId(
                        xtreamId,
                        playlistId,
                        type
                    );
                    return {
                        categories: rows
                            .filter((row) => row.xtream_id === xtreamId)
                            .map((row) => row.category_id),
                        unaided: found?.category_id,
                    };
                },
                { playlistId, kind }
            );
            expect(categories).toHaveLength(2);
            expect(categories).toContain(unaided);
            // The one the app cannot find without its address: « Back » to
            // the other would look right with the address's category lost.
            categoryId = String(categories.find((id) => id !== unaided));
            parent = parent.slice(0, parent.lastIndexOf('/') + 1) + categoryId;
        }
        await page.evaluate((categoryId) => {
            const url = new URL(location.href);
            const segments = url.pathname.split('/');
            segments[segments.length - 2] = categoryId;
            url.pathname = segments.join('/');
            history.replaceState(history.state, '', url);
        }, categoryId);
    }
    await reloadFromMainProcess(app);
    await expectRendererReloadedOnRoute(
        page,
        new RegExp(`/${kind}/[^/]+/[^/]+$`)
    );
    await expect(page.locator('app-portal-detail-shell h1')).toBeVisible();
    const index = await page.evaluate(() => navigation.currentEntry?.index);
    await page.getByTestId('workspace-header-back').click();
    await expect(page).toHaveURL(parent);
    await expect(card).toBeVisible();
    expect(await page.evaluate(() => navigation.currentEntry?.index)).toBe(
        index
    );
    await expect(page.getByTestId('workspace-header-back')).toHaveCount(0);
    await card.click();
    await expect(page.locator('app-portal-detail-shell h1')).toBeVisible();
    await page.getByTestId('workspace-header-back').click();
    await expect(page).toHaveURL(parent);
}

test('@electron @xtream reloaded movie and series details return to their owning category, whichever ID their address holds', async ({
    dataDir,
}) => {
    test.setTimeout(120_000);
    const app = await launchElectronApp(dataDir);
    const page = app.mainWindow;
    try {
        for (const categoryIdentity of [
            'catalog',
            'provider',
            'duplicate',
        ] as const) {
            // « provider » reads the catalogue « catalog » has just imported.
            if (categoryIdentity !== 'provider') {
                const duplicates = categoryIdentity === 'duplicate';
                if (duplicates) await openSources(page);
                await addXtreamPortal(page, {
                    serverUrl,
                    name: duplicates
                        ? 'Synthetic Duplicates'
                        : 'Synthetic Source A',
                    username: duplicates
                        ? 'synthetic-duplicates'
                        : 'synthetic-a',
                    password: 'synthetic-only',
                });
                await waitForXtreamWorkspaceReady(page);
            }
            for (const kind of ['vod', 'series'] as const) {
                await test.step(`${kind}, ${categoryIdentity} category ID`, async () => {
                    // A new account opens on its movies.
                    if (kind === 'series') {
                        await openWorkspaceSection(page, 'Series');
                    } else if (categoryIdentity === 'provider') {
                        await openWorkspaceSection(page, 'Movies');
                    }
                    await reloadedDetailReturnsToItsCategory(
                        app,
                        kind,
                        categoryIdentity
                    );
                });
            }
        }
    } finally {
        await closeElectronApp(app);
    }
});

test('@electron @xtream searched foreign movie and series favorites retain tab and All playlists through history', async ({
    dataDir,
}) => {
    test.setTimeout(120_000);
    const app = await launchElectronApp(dataDir);
    const page = app.mainWindow;
    try {
        for (const source of ['A', 'B']) {
            if (source === 'B') await openSources(page);
            await addXtreamPortal(page, {
                serverUrl,
                name: `Synthetic Source ${source}`,
                username: `synthetic-${source.toLowerCase()}`,
                password: 'synthetic-only',
            });
            await waitForXtreamWorkspaceReady(page);
        }
        const playlistId = /xtreams\/([^/]+)/.exec(page.url())?.[1];
        if (!playlistId) throw new Error('Synthetic source id missing');
        const titles = await page.evaluate(async (id) => {
            const titles = { movie: '', series: '' };
            for (const kind of ['movie', 'series'] as const) {
                const [item] = await window.electron.dbGetContent(id, kind);
                await window.electron.dbAddFavorite(item.id, id);
                titles[kind] = item.title;
            }
            return titles;
        }, playlistId);
        await openAccountByTitle(page, 'Synthetic Source A');
        await openGlobalFavorites(page);
        await switchUnifiedCollectionScope(page, 'All playlists');
        for (const type of ['movie', 'series'] as const) {
            const title = titles[type];
            await switchUnifiedCollectionContent(
                page,
                type === 'movie' ? 'Movies' : 'Series'
            );
            // C200 (Hugo, 29 Nov 2026 at 18:05: « Q2, oui »): with an Xtream
            // account active, the bar looks through the whole account and the
            // page's own field filters the favourites, by the same `q`.
            const search = page.getByTestId('page-list-search');
            await expect(search).toBeEnabled();
            await search.fill(title);
            await expect(page).toHaveURL(/\?q=/);
            const card = page.locator('app-content-card');
            await expect(card).toHaveCount(1);
            await card.click();
            await expect(page.locator('app-portal-detail-shell h1')).toHaveText(
                title
            );
            await page.getByTestId('workspace-header-back').click();
            await expect(
                page.getByRole('radio', { name: /All playlists/ })
            ).toHaveAttribute('aria-checked', 'true');
            await expect(card).toContainText(title);
            expect(
                await page.evaluate(() => history.state.collectionViewState)
            ).toEqual({ selectedContentType: type, scope: 'all' });
            await page.goForward();
            await expect(page.locator('app-portal-detail-shell h1')).toHaveText(
                title
            );
            await page.goBack();
            await expect(card).toContainText(title);
            await search.fill('');
            await expect(page).not.toHaveURL(/\?q=/);
            await expect(card).toContainText(title);
            await expect(
                page.getByRole('radio', { name: /All playlists/ })
            ).toHaveAttribute('aria-checked', 'true');
            expect(
                await page.evaluate(() => history.state.collectionViewState)
            ).toEqual({ selectedContentType: type, scope: 'all' });
            await card.click();
            await expect(page.locator('app-portal-detail-shell h1')).toHaveText(
                title
            );
            await page.getByTestId('workspace-header-back').click();
            await expect(card).toContainText(title);
            await expect(
                page.getByRole('radio', { name: /All playlists/ })
            ).toHaveAttribute('aria-checked', 'true');
        }
    } finally {
        await closeElectronApp(app);
    }
});

test('@electron @xtream favorites and recent retain collection context after full renderer reload', async ({
    dataDir,
}) => {
    test.setTimeout(180_000);
    const app = await launchElectronApp(dataDir);
    const page = app.mainWindow;
    const collectionViewState = () =>
        page.evaluate(() => history.state.collectionViewState);
    try {
        // Favourites and the history (T16) draw « This account / All
        // accounts » from two accounts on; the reload source, added
        // last, stays active.
        await addXtreamPortal(page, {
            serverUrl,
            name: 'Synthetic Source A',
            username: 'synthetic-a',
            password: 'synthetic-only',
        });
        await waitForXtreamWorkspaceReady(page);
        await openSources(page);
        await addXtreamPortal(page, {
            serverUrl,
            name: 'Synthetic Reload Source',
            username: 'synthetic-reload',
            password: 'synthetic-only',
        });
        await waitForXtreamWorkspaceReady(page);
        const id = /xtreams\/([^/]+)/.exec(page.url())?.[1];
        if (!id) throw new Error('Synthetic source id missing');
        await page.evaluate(async (id) => {
            for (const type of ['live', 'movie', 'series'] as const) {
                const [item] = await window.electron.dbGetContent(id, type);
                await window.electron.dbAddFavorite(item.id, id);
                await window.electron.dbAddRecentItem(item.id, id);
            }
        }, id);
        for (const mode of ['favorites', 'recent'] as const) {
            if (mode === 'favorites') await openGlobalFavorites(page);
            else await openGlobalRecent(page);
            for (const [label, type, scope, reload] of [
                ['Live TV', 'live', 'All playlists', reloadFromRenderer],
                ['Movies', 'movie', 'All playlists', reloadFromMainProcess],
                ['Series', 'series', 'This playlist', reloadFromRenderer],
            ] as const) {
                await switchUnifiedCollectionScope(page, scope);
                await switchUnifiedCollectionContent(page, label);
                const expected = {
                    selectedContentType: type,
                    scope: scope === 'All playlists' ? 'all' : 'playlist',
                };
                await expect.poll(collectionViewState).toEqual(expected);
                await reload(app);
                await expectRendererReloadedOnRoute(
                    page,
                    new RegExp(`/workspace/global-${mode}(?:\\?.*)?$`)
                );
                await expect(
                    page.getByRole('radio', { name: new RegExp(scope) })
                ).toHaveAttribute('aria-checked', 'true');
                await expect.poll(collectionViewState).toEqual(expected);
                // Favourites (T14 F3) and the history (T16) name the kind on
                // the old app's pills.
                await expect(
                    page.locator(
                        mode === 'favorites'
                            ? `.fav-pill[data-pill="${type}"]`
                            : `.hist-chip[data-pill="${type}"]`
                    )
                ).toHaveAttribute('aria-pressed', 'true');
                if (type === 'live') {
                    await expect(
                        page.locator('app-unified-live-tab')
                    ).toBeVisible();
                    continue;
                }
                const card = page.locator('app-content-card').first();
                await expect(card).toBeVisible();
                await card.click();
                await expect(
                    page.locator('app-portal-detail-shell h1')
                ).toBeVisible();
                await page.goBack();
                await expect(card).toBeVisible();
                await page.goForward();
                await expect(
                    page.locator('app-portal-detail-shell h1')
                ).toBeVisible();
                await page.goBack();
                await expect(card).toBeVisible();
                await expect.poll(collectionViewState).toEqual(expected);
            }
        }
        // The source's server down, each collection still reads its rows on
        // the view it was left on: the history, still open, then the
        // favourites, which the deletions below end on.
        for (const mode of ['recent', 'favorites'] as const) {
            if (mode === 'favorites') await openGlobalFavorites(page);
            await switchUnifiedCollectionScope(page, 'This playlist');
            await switchUnifiedCollectionContent(page, 'Series');
            const expected = {
                selectedContentType: 'series',
                scope: 'playlist',
            };
            await expect.poll(collectionViewState).toEqual(expected);
            reloadSourceUnavailable = true;
            await reloadFromMainProcess(app);
            await expectRendererReloadedOnRoute(
                page,
                new RegExp(`/workspace/global-${mode}$`)
            );
            await expect(
                page.locator('app-content-card').first()
            ).toBeVisible();
            await expect.poll(collectionViewState).toEqual(expected);
            reloadSourceUnavailable = false;
        }
        await openSources(page);
        await deleteSource(page, 'Synthetic Reload Source');
        await deleteSource(page, 'Synthetic Source A');
        await page.goBack();
        await expect(page).toHaveURL(/\/workspace\/global-favorites$/);
        await reloadFromRenderer(app);
        await expectRendererReloadedOnRoute(
            page,
            /\/workspace\/global-favorites$/
        );
        await expect(page.locator('.scope-toggle')).toHaveCount(0);
        await expect(page.locator('app-content-card')).toHaveCount(0);
        await expect(page.locator('app-portal-detail-shell h1')).toHaveCount(0);
        await expect(
            page.getByRole('heading', { name: 'No favorites to show' })
        ).toBeVisible();
        await expect(
            page.getByRole('button', { name: 'Add Your First Playlist' })
        ).toBeVisible();
    } finally {
        reloadSourceUnavailable = false;
        await closeElectronApp(app);
    }
});
