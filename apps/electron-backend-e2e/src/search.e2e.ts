import { APIRequestContext, Locator, Page } from '@playwright/test';
import { readFileSync } from 'fs';
import {
    addStalkerPortal,
    addXtreamPortal,
    CHANNEL_STAR,
    closeElectronApp,
    defaultStalkerMacAddress,
    expect,
    catalogListSearchSelector,
    expectNoWorkspaceSearchScope,
    expectNoWorkspaceSearchStatus,
    liveSidebarListSearchSelector,
    fillCatalogListSearch,
    fillLiveSidebarListSearch,
    fillWorkspaceSearch,
    goToDashboard,
    importM3uPlaylistFromNativeDialog,
    launchElectronApp,
    m3uFixturePath,
    openGlobalFavorites,
    resetMockServers,
    stalkerMockServer,
    test,
    waitForM3uCatalog,
    waitForPortalDebugEvent,
    waitForStalkerCatalog,
    waitForXtreamCatalog,
    xtreamMockServer,
} from './electron-test-fixtures';
import { liftedCard } from './card-hover.helpers';
import { openBarTab } from './workspace-bar.helpers';

type XtreamCategory = {
    category_id: string;
    category_name: string;
};

type XtreamVodStream = {
    category_id?: string;
    id?: number | string;
    name?: string;
    series_id?: number | string;
    stream_id?: number | string;
    title?: string;
    xtream_id?: number | string;
};

type StalkerCategory = {
    id: string;
    title: string;
};

type StalkerProxyPayload<T> = {
    payload: {
        js: T;
    };
};

type StalkerOrderedList<T> = {
    cur_page: number;
    data: T[];
    max_page_items: number;
    total_items: number;
    total_pages: number;
};

type StalkerContentItem = {
    id?: number | string;
    name?: string;
    o_name?: string;
};

type XtreamVodFixture = {
    candidateTitles: string[];
    categoryId: string;
    categoryName: string;
    controlTitle: string;
    itemId: string;
    targetTitle: string;
};

type StalkerCategoryFixture = {
    categoryId: string;
    categoryName: string;
    controlTitle: string;
    targetTitle: string;
};

type M3uFixtureItem = {
    groupTitle: string;
    name: string;
    url: string;
};

type M3uSearchFixture = {
    controlTitle: string;
    groupTitle: string;
    siblingTitle: string;
    targetTitle: string;
};

const headerSearchSelector =
    'app-workspace-shell-header .search-field input[type="search"]';
const xtreamSearchUsername = 'minimal';
const xtreamSearchPassword = 'minimal';

test.describe('Electron Workspace Search', () => {
    test('@search @m3u filters all channels from the workspace header on playlist routes', async ({
        dataDir,
    }) => {
        const sample = loadM3uSearchFixture();
        const app = await launchElectronApp(dataDir);

        try {
            await importM3uPlaylistFromNativeDialog(app, m3uFixturePath);
            await waitForM3uCatalog(app.mainWindow);

            await fillWorkspaceSearch(app.mainWindow, sample.targetTitle);

            await expectPathname(
                app.mainWindow,
                /\/workspace\/playlists\/[^/]+\/all$/
            );
            await expectQueryParam(app.mainWindow, 'q', sample.targetTitle);
            await expectNoWorkspaceSearchScope(app.mainWindow);
            await expect(
                channelItemByTitle(app.mainWindow, sample.targetTitle).first()
            ).toBeVisible();
            await expect(
                channelItemByTitle(app.mainWindow, sample.controlTitle)
            ).toHaveCount(0);
        } finally {
            await closeElectronApp(app);
        }
    });

    test('@search @m3u filters grouped channels by group and channel title from the workspace header', async ({
        dataDir,
    }) => {
        const sample = loadM3uSearchFixture();
        const app = await launchElectronApp(dataDir);

        try {
            await importM3uPlaylistFromNativeDialog(app, m3uFixturePath);
            await waitForM3uCatalog(app.mainWindow);
            await openWorkspaceSection(app.mainWindow, 'Groups');

            await fillWorkspaceSearch(app.mainWindow, sample.groupTitle);

            await expectPathname(
                app.mainWindow,
                /\/workspace\/playlists\/[^/]+\/groups$/
            );
            await expectQueryParam(app.mainWindow, 'q', sample.groupTitle);
            await expectNoWorkspaceSearchScope(app.mainWindow);
            await expect(
                groupPanelHeader(app.mainWindow, sample.groupTitle)
            ).toHaveCount(1);
            await expect(
                groupPanelHeader(app.mainWindow, sample.groupTitle).first()
            ).toContainText(sample.groupTitle);
            await expect(
                groupPanelHeader(app.mainWindow, sample.groupTitle).first()
            ).toContainText('2');
            await ensureGroupSelected(app.mainWindow, sample.groupTitle);
            await expect(
                channelItemByTitle(app.mainWindow, sample.targetTitle).first()
            ).toBeVisible();
            await expect(
                channelItemByTitle(app.mainWindow, sample.siblingTitle).first()
            ).toBeVisible();
            await expect(
                channelItemByTitle(app.mainWindow, sample.controlTitle)
            ).toHaveCount(0);

            await fillWorkspaceSearch(app.mainWindow, sample.targetTitle);

            await expectQueryParam(app.mainWindow, 'q', sample.targetTitle);
            await expect(
                groupPanelHeader(app.mainWindow, sample.groupTitle).first()
            ).toContainText(sample.groupTitle);
            await expect(
                groupPanelHeader(app.mainWindow, sample.groupTitle).first()
            ).toContainText('1');
            await ensureGroupSelected(app.mainWindow, sample.groupTitle);
            await expect(
                channelItemByTitle(app.mainWindow, sample.targetTitle).first()
            ).toBeVisible();
            await expect(
                channelItemByTitle(app.mainWindow, sample.siblingTitle)
            ).toHaveCount(0);
            await expect(
                channelItemByTitle(app.mainWindow, sample.controlTitle)
            ).toHaveCount(0);
        } finally {
            await closeElectronApp(app);
        }
    });

    // « Favorites » of a playlist opens the global favorites
    // (openWorkspaceSection), so the playlist-favorites test of this file was
    // this one's journey: its group-title search is the second half below
    // (the test hunt, 22 Dec 2026).
    test('@search @m3u filters global favorites from the workspace rail without leaving the persisted query model', async ({
        dataDir,
    }) => {
        const sample = loadM3uSearchFixture();
        const app = await launchElectronApp(dataDir);

        try {
            await importM3uPlaylistFromNativeDialog(app, m3uFixturePath);
            await waitForM3uCatalog(app.mainWindow);
            await toggleFavoriteForChannel(app.mainWindow, sample.targetTitle);
            await toggleFavoriteForChannel(app.mainWindow, sample.controlTitle);
            await openGlobalFavorites(app.mainWindow);

            await expectPathname(
                app.mainWindow,
                /\/workspace\/global-favorites$/
            );
            await fillWorkspaceSearch(app.mainWindow, sample.targetTitle);

            await expectQueryParam(app.mainWindow, 'q', sample.targetTitle);
            await expectNoWorkspaceSearchScope(app.mainWindow);
            await expect(
                channelItemByTitle(app.mainWindow, sample.targetTitle).first()
            ).toBeVisible();
            await expect(
                channelItemByTitle(app.mainWindow, sample.controlTitle)
            ).toHaveCount(0);

            // A group's title finds its favorite channels, not the others'.
            await fillWorkspaceSearch(app.mainWindow, sample.groupTitle);

            await expectPathname(
                app.mainWindow,
                /\/workspace\/global-favorites$/
            );
            await expectQueryParam(app.mainWindow, 'q', sample.groupTitle);
            await expectNoWorkspaceSearchScope(app.mainWindow);
            await expect(
                channelItemByTitle(app.mainWindow, sample.targetTitle).first()
            ).toBeVisible();
            await expect(
                channelItemByTitle(app.mainWindow, sample.controlTitle)
            ).toHaveCount(0);
        } finally {
            await closeElectronApp(app);
        }
    });

    // C61 1 B (Hugo, 18 Nov 2026 at 12:55 and 14:12): on Films and Series the
    // list is filtered from its own field, the bar searches the whole account.
    test('@search @xtream filters VOD content from the list field on a category route', async ({
        dataDir,
        request,
    }) => {
        await resetMockServers(request, ['xtream']);
        const sample = await fetchXtreamVodFixture(request);

        const app = await launchElectronApp(dataDir);

        try {
            await addXtreamPortal(app.mainWindow, {
                password: xtreamSearchPassword,
                username: xtreamSearchUsername,
            });
            await waitForXtreamWorkspaceReady(app.mainWindow);
            await openWorkspaceSection(app.mainWindow, 'Movies');
            await expectPathname(
                app.mainWindow,
                /\/workspace\/xtreams\/[^/]+\/vod$/
            );

            await clickCategoryByNameExact(app.mainWindow, sample.categoryName);
            await expect(
                app.mainWindow
                    .locator('.category-content-layout mat-card')
                    .first()
            ).toBeVisible({
                timeout: 20000,
            });
            const resolvedTitles = await resolveVisibleXtreamTitles(
                app.mainWindow,
                sample
            );
            await fillCatalogListSearch(
                app.mainWindow,
                resolvedTitles.targetTitle
            );

            await expectPathname(
                app.mainWindow,
                /\/workspace\/xtreams\/[^/]+\/vod\/[^/]+$/
            );
            // The bar keeps its own term: the account's search, not the list's.
            await expect(
                app.mainWindow.locator(headerSearchSelector)
            ).toHaveValue('');
            await expectQueryParam(
                app.mainWindow,
                'q',
                resolvedTitles.targetTitle
            );
            await expectSearchCategory(app.mainWindow, sample.categoryName);
            const contentLayout = app.mainWindow.locator(
                '.category-content-layout'
            );
            await expect(contentLayout).toContainText(
                flexibleTextPattern(resolvedTitles.targetTitle)
            );
            await expect(contentLayout).not.toContainText(
                flexibleTextPattern(resolvedTitles.controlTitle)
            );

            await clearCategoryWithPendingSearch(
                app.mainWindow,
                `${resolvedTitles.targetTitle} `,
                'all'
            );
            await expectPathname(
                app.mainWindow,
                /\/workspace\/xtreams\/[^/]+\/vod$/
            );
            await expectSearchCategory(app.mainWindow, null);
            await expectQueryParam(
                app.mainWindow,
                'q',
                resolvedTitles.targetTitle
            );
            await expect(
                app.mainWindow.locator(catalogListSearchSelector)
            ).toHaveValue(`${resolvedTitles.targetTitle} `);
            await expect(app.mainWindow.locator('app-grid-list')).toContainText(
                flexibleTextPattern(resolvedTitles.targetTitle)
            );

            await clickCategoryByNameExact(app.mainWindow, sample.categoryName);
            await clearCategoryWithPendingSearch(
                app.mainWindow,
                `${resolvedTitles.targetTitle} draft`,
                'sidebar',
                `${resolvedTitles.targetTitle} `
            );
            await expectPathname(
                app.mainWindow,
                /\/workspace\/xtreams\/[^/]+\/vod$/
            );
            await expectQueryParam(
                app.mainWindow,
                'q',
                resolvedTitles.targetTitle
            );
            const input = app.mainWindow.locator(catalogListSearchSelector);
            await expect(input).toHaveValue(`${resolvedTitles.targetTitle} `);
            await input.press('End');
            await input.pressSequentially('Beta');
            await expect(input).toHaveValue(
                `${resolvedTitles.targetTitle} Beta`
            );
            await expectQueryParam(
                app.mainWindow,
                'q',
                `${resolvedTitles.targetTitle} Beta`
            );
            await expect(
                app.mainWindow.locator(headerSearchSelector)
            ).toHaveValue('');
        } finally {
            await closeElectronApp(app);
        }
    });

    test('@search @xtream filters series content from the list field on a category route', async ({
        dataDir,
        request,
    }) => {
        await resetMockServers(request, ['xtream']);
        const sample = await fetchXtreamSeriesFixture(request);

        const app = await launchElectronApp(dataDir);

        try {
            await addXtreamPortal(app.mainWindow, {
                password: xtreamSearchPassword,
                username: xtreamSearchUsername,
            });
            await waitForXtreamWorkspaceReady(app.mainWindow);
            await openWorkspaceSection(app.mainWindow, 'Series');
            await expectPathname(
                app.mainWindow,
                /\/workspace\/xtreams\/[^/]+\/series$/
            );

            await clickCategoryByNameExact(app.mainWindow, sample.categoryName);
            try {
                await expect(
                    app.mainWindow
                        .locator('.category-content-layout mat-card')
                        .first()
                ).toBeVisible({
                    timeout: 5000,
                });
            } catch {
                await openWorkspaceSection(app.mainWindow, 'Series');
                await expectPathname(
                    app.mainWindow,
                    /\/workspace\/xtreams\/[^/]+\/series$/
                );
                await clickCategoryByNameExact(
                    app.mainWindow,
                    sample.categoryName
                );
                await expect(
                    app.mainWindow
                        .locator('.category-content-layout mat-card')
                        .first()
                ).toBeVisible({
                    timeout: 20000,
                });
            }
            const resolvedTitles = await resolveVisibleXtreamTitles(
                app.mainWindow,
                sample
            );
            await fillCatalogListSearch(
                app.mainWindow,
                resolvedTitles.targetTitle
            );

            await expectPathname(
                app.mainWindow,
                /\/workspace\/xtreams\/[^/]+\/series(?:\/[^/]+)?$/
            );
            await expectQueryParam(
                app.mainWindow,
                'q',
                resolvedTitles.targetTitle
            );
            await expectSearchCategory(app.mainWindow, sample.categoryName);
            const contentLayout = app.mainWindow.locator(
                '.category-content-layout'
            );
            await expect(contentLayout).toContainText(
                flexibleTextPattern(resolvedTitles.targetTitle)
            );
            await expect(contentLayout).not.toContainText(
                flexibleTextPattern(resolvedTitles.controlTitle)
            );

            // The bar (Ctrl+F's field) searches the whole account: its own
            // term, and Enter opens the account's search, as from the Home.
            const bar = app.mainWindow.locator(headerSearchSelector);
            await expect(bar).toHaveValue('');
            await fillWorkspaceSearch(
                app.mainWindow,
                resolvedTitles.targetTitle,
                { submit: true }
            );
            await expectPathname(
                app.mainWindow,
                /\/workspace\/xtreams\/[^/]+\/search$/
            );
            await expectQueryParam(
                app.mainWindow,
                'q',
                resolvedTitles.targetTitle
            );
            await expect(bar).toHaveValue(resolvedTitles.targetTitle);
            await expectNoWorkspaceSearchScope(app.mainWindow);
        } finally {
            await closeElectronApp(app);
        }
    });

    test('@search @xtream filters VOD and series root views across categories', async ({
        dataDir,
        request,
    }) => {
        await resetMockServers(request, ['xtream']);
        const vodSample = await fetchXtreamVodFixture(request);
        const seriesSample = await fetchXtreamSeriesFixture(request);

        const app = await launchElectronApp(dataDir);

        try {
            await addXtreamPortal(app.mainWindow, {
                password: xtreamSearchPassword,
                username: xtreamSearchUsername,
            });
            await waitForXtreamWorkspaceReady(app.mainWindow);

            await expectXtreamRootCatalogSearch(app.mainWindow, {
                pathPattern: /\/workspace\/xtreams\/[^/]+\/vod$/,
                sample: vodSample,
                sectionLabel: 'Movies',
            });
            await expect(
                app.mainWindow.locator(catalogListSearchSelector)
            ).toHaveValue(vodSample.targetTitle);

            await fillCatalogListSearch(app.mainWindow, '');
            await openWorkspaceSection(app.mainWindow, 'Series');

            await expectXtreamRootCatalogSearch(app.mainWindow, {
                pathPattern: /\/workspace\/xtreams\/[^/]+\/series$/,
                sample: seriesSample,
                sectionLabel: 'Series',
            });
            await expect(
                app.mainWindow.locator(catalogListSearchSelector)
            ).toHaveValue(seriesSample.targetTitle);
        } finally {
            await closeElectronApp(app);
        }
    });

    test('@search @xtream excludes hidden VOD categories from root search', async ({
        dataDir,
        request,
    }) => {
        await resetMockServers(request, ['xtream']);
        const sample = await fetchXtreamVodFixture(request);
        const app = await launchElectronApp(dataDir);

        try {
            await addXtreamPortal(app.mainWindow, {
                password: xtreamSearchPassword,
                username: xtreamSearchUsername,
            });
            await waitForXtreamWorkspaceReady(app.mainWindow);
            await openWorkspaceSection(app.mainWindow, 'Movies');
            await expectPathname(
                app.mainWindow,
                /\/workspace\/xtreams\/[^/]+\/vod$/
            );

            // The cards, not the page's text: an empty state may repeat the
            // searched title, and the page passed only while its search was
            // still on its way (measured on master, 18 Nov 2026).
            const titleCards = app.mainWindow
                .locator('.category-content-layout app-grid-list mat-card')
                .filter({ hasText: flexibleTextPattern(sample.targetTitle) });
            await fillCatalogListSearch(app.mainWindow, sample.targetTitle);
            await expect(titleCards.first()).toBeVisible({ timeout: 20000 });
            await fillCatalogListSearch(app.mainWindow, '');

            await app.mainWindow
                .getByRole('button', {
                    name: 'Manage categories',
                    exact: true,
                })
                .click();
            const dialog = app.mainWindow
                .locator('mat-dialog-container')
                .last();
            await expect(dialog).toBeVisible();
            const category = dialog.locator(
                `.category-item[data-category-id="${sample.categoryId}"]`
            );
            await expect(category).toBeVisible();
            await category.getByRole('checkbox').uncheck();
            await dialog
                .getByRole('button', { name: 'Save', exact: true })
                .click();
            await expect(dialog).toBeHidden();

            await fillCatalogListSearch(app.mainWindow, sample.targetTitle);
            await expectSearchCategory(app.mainWindow, null);
            // This search's empty state (the old page's « Rien à afficher
            // ici. »), then not one card with the title.
            await expect(
                app.mainWindow
                    .locator('.category-content-layout app-grid-list')
                    .getByTestId('catalog-empty')
            ).toBeVisible({ timeout: 20000 });
            await expect(titleCards).toHaveCount(0);
        } finally {
            await closeElectronApp(app);
        }
    });

    // C70 A (Hugo, 18 Nov 2026 at 20:05: « La loupe permettrait de
    // rechercher des choses dans tout »): Direct as Films — its own field
    // filters the tiles where they are and heads a category's list; the bar
    // searches the whole account.
    test('@search @xtream filters live root and category scopes while preserving playback sidebar', async ({
        dataDir,
        request,
    }) => {
        await resetMockServers(request, ['xtream']);
        const sample = await fetchXtreamLiveFixture(request);

        const app = await launchElectronApp(dataDir);

        try {
            await addXtreamPortal(app.mainWindow, {
                password: xtreamSearchPassword,
                username: xtreamSearchUsername,
            });
            await waitForXtreamWorkspaceReady(app.mainWindow);
            await openWorkspaceSection(app.mainWindow, 'Live TV');
            await expectPathname(
                app.mainWindow,
                /\/workspace\/xtreams\/[^/]+\/live$/
            );

            await fillCatalogListSearch(app.mainWindow, sample.targetTitle);

            await expectPathname(
                app.mainWindow,
                /\/workspace\/xtreams\/[^/]+\/live$/
            );
            await expectQueryParam(app.mainWindow, 'q', sample.targetTitle);
            await expectSearchCategory(app.mainWindow, null);
            // The bar keeps its own term: the account's search, not the list's.
            await expect(
                app.mainWindow.locator(headerSearchSelector)
            ).toHaveValue('');
            // The tiles, filtered where they are: no list opens on the left.
            await expect(
                liveTileByTitle(app.mainWindow, sample.targetTitle).first()
            ).toBeVisible({ timeout: 20000 });
            await expect(
                liveTileByTitle(app.mainWindow, sample.controlTitle)
            ).toHaveCount(0);
            await expect(liveChannelSidebar(app.mainWindow)).toHaveCount(0);

            await liveTileByTitle(app.mainWindow, sample.targetTitle)
                .first()
                .click();

            await expect(
                app.mainWindow.locator(
                    'app-live-stream-layout .content-container .video-player'
                )
            ).toBeVisible({ timeout: 20000 });
            await expect(
                liveChannelSidebar(app.mainWindow)
                    .locator('[data-test-id="channel-item"]')
                    .first()
            ).toBeVisible();
            await expect(
                channelItemByTitle(app.mainWindow, sample.targetTitle).first()
            ).toHaveClass(/(^|\s)active(\s|$)/);
            // The same field now heads the category's list, its term kept.
            await expect(
                app.mainWindow.locator(liveSidebarListSearchSelector)
            ).toHaveValue(sample.targetTitle);

            await fillLiveSidebarListSearch(app.mainWindow, '');
            await expectQueryParamAbsent(app.mainWindow, 'q');
            await expectSearchCategory(app.mainWindow, sample.categoryName);
            await app.mainWindow
                .locator(
                    'app-workspace-context-panel .category-item[aria-current="true"]:visible'
                )
                .click();
            await expectSearchCategory(app.mainWindow, null);
            await expect(liveChannelSidebar(app.mainWindow)).toBeVisible();
            await expect(
                channelItemByTitle(app.mainWindow, sample.controlTitle).first()
            ).toBeVisible();
            await clickCategoryByNameExact(app.mainWindow, sample.categoryName);
            await expectSearchCategory(app.mainWindow, sample.categoryName);
            await expect(
                app.mainWindow.locator(
                    'app-live-stream-layout .content-container .video-player'
                )
            ).toBeVisible({ timeout: 20000 });
            await expect(
                channelItemByTitle(app.mainWindow, sample.targetTitle).first()
            ).toHaveClass(/(^|\s)active(\s|$)/);
            await fillLiveSidebarListSearch(app.mainWindow, sample.targetTitle);

            await expectPathname(
                app.mainWindow,
                /\/workspace\/xtreams\/[^/]+\/live(?:\/[^/]+)?$/
            );
            await expectQueryParam(app.mainWindow, 'q', sample.targetTitle);
            await expectSearchCategory(app.mainWindow, sample.categoryName);
            await expect(
                channelItemByTitle(app.mainWindow, sample.targetTitle).first()
            ).toBeVisible({ timeout: 20000 });
            await expect(
                channelItemByTitle(app.mainWindow, sample.controlTitle)
            ).toHaveCount(0);

            const player = app.mainWindow.locator(
                'app-live-stream-layout .content-container .video-player'
            );
            const originalPlayer = await player.elementHandle();
            // The column's current category leaves it, the search kept: the
            // chip's clear did the same (`clearCategoryScope`) before C61 1 B.
            await app.mainWindow
                .locator(
                    'app-workspace-context-panel .category-item[aria-current="true"]:visible'
                )
                .click();
            await expectPathname(
                app.mainWindow,
                /\/workspace\/xtreams\/[^/]+\/live$/
            );
            await expectSearchCategory(app.mainWindow, null);
            await expectQueryParam(app.mainWindow, 'q', sample.targetTitle);
            await expect(
                app.mainWindow.locator(liveSidebarListSearchSelector)
            ).toHaveValue(sample.targetTitle);
            await expect(player).toBeVisible();
            expect(
                await originalPlayer?.evaluate((element) => element.isConnected)
            ).toBe(true);
            await expect(
                channelItemByTitle(app.mainWindow, sample.targetTitle).first()
            ).toHaveClass(/(^|\s)active(\s|$)/);
            await fillLiveSidebarListSearch(app.mainWindow, '');
            await expect(liveChannelSidebar(app.mainWindow)).toBeVisible();
            await expect(
                channelItemByTitle(app.mainWindow, sample.controlTitle).first()
            ).toBeVisible();
            expect(
                await originalPlayer?.evaluate((element) => element.isConnected)
            ).toBe(true);

            // The bar (Ctrl+F's field) searches the whole account: its own
            // term, and Enter opens the account's search, as from Films.
            const bar = app.mainWindow.locator(headerSearchSelector);
            await expect(bar).toHaveValue('');
            await fillWorkspaceSearch(app.mainWindow, sample.targetTitle, {
                submit: true,
            });
            await expectPathname(
                app.mainWindow,
                /\/workspace\/xtreams\/[^/]+\/search$/
            );
            await expectQueryParam(app.mainWindow, 'q', sample.targetTitle);
            await expect(bar).toHaveValue(sample.targetTitle);
            await expectNoWorkspaceSearchScope(app.mainWindow);
        } finally {
            await closeElectronApp(app);
        }
    });

    test('@search @xtream promotes dashboard header search into advanced playlist search', async ({
        dataDir,
        request,
    }) => {
        await resetMockServers(request, ['xtream']);
        const sample = await fetchXtreamVodFixture(request);
        const xtreamQueries = buildXtreamSearchQueries(
            sample.targetTitle,
            sample.controlTitle
        );

        const app = await launchElectronApp(dataDir);

        try {
            await addXtreamPortal(app.mainWindow, {
                password: xtreamSearchPassword,
                username: xtreamSearchUsername,
            });
            await waitForXtreamWorkspaceReady(app.mainWindow);
            await goToDashboard(app.mainWindow);
            await performXtreamPlaylistSearch(app.mainWindow, xtreamQueries);
            await expectNoWorkspaceSearchScope(app.mainWindow);
            const first = xtreamSearchResultCards(app.mainWindow).first();
            await expect(first).toBeVisible({ timeout: 20000 });
            // Under the mouse, a card of the first row stays whole.
            await expect
                .poll(() => liftedCard(first))
                .toEqual({ rose: 3, cut: 0 });
            await app.mainWindow.screenshot({
                path: test.info().outputPath('recherche-sous-la-souris.png'),
            });
        } finally {
            await closeElectronApp(app);
        }
    });

    test('@search @xtream restores the search term and results after returning from a result detail route', async ({
        dataDir,
        request,
    }) => {
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);

        try {
            // The default account: 91 of its films and series hold « ive »,
            // the search gives 50 of them; the window shows a whole row.
            await addXtreamPortal(app.mainWindow);
            await waitForXtreamWorkspaceReady(app.mainWindow);
            await app.mainWindow.setViewportSize({ width: 1200, height: 820 });
            await goToDashboard(app.mainWindow);
            const xtreamQuery = await performXtreamPlaylistSearch(
                app.mainWindow,
                ['ive']
            );

            // DEFAUT-RECHERCHE-PLACE: down with the wheel, rows below.
            const left = await wheelDownResults(app.mainWindow);
            await app.mainWindow.screenshot({
                path: test.info().outputPath('recherche-place-quittee.png'),
                animations: 'disabled',
            });
            await xtreamSearchResultCards(app.mainWindow)
                .nth(left.index)
                .click();

            await expectPathname(
                app.mainWindow,
                /\/workspace\/xtreams\/[^/]+\/(?:vod|live|series)\/[^/]+\/[^/]+$/
            );

            await app.mainWindow.goBack();

            await expectPathname(
                app.mainWindow,
                /\/workspace\/xtreams\/[^/]+\/search$/
            );
            await expectQueryParam(app.mainWindow, 'q', xtreamQuery);
            await expect(
                app.mainWindow.locator(headerSearchSelector)
            ).toHaveValue(xtreamQuery);
            // Where it was left: the same title at the same place.
            await expect(
                xtreamSearchResultCards(app.mainWindow).first()
            ).toBeAttached({ timeout: 20000 });
            await app.mainWindow.screenshot({
                path: test.info().outputPath('recherche-place-revenue.png'),
                animations: 'disabled',
            });
            await expect
                .poll(() => searchResultsPlace(app.mainWindow))
                .toEqual(left);

            // The search page's Back is the header's leading button, not an
            // arrow beside its title, and it returns to the dashboard.
            const headerBack = app.mainWindow.getByTestId(
                'workspace-header-back'
            );
            await expect(headerBack).toBeVisible();
            await expect(
                app.mainWindow.getByRole('button', {
                    name: 'Back',
                    exact: true,
                })
            ).toHaveCount(1);
            await headerBack.click();
            await expectPathname(app.mainWindow, /\/workspace\/dashboard$/);
        } finally {
            await closeElectronApp(app);
        }
    });

    test('@search @xtream filters playlist favorites from the workspace header', async ({
        dataDir,
        request,
    }) => {
        await resetMockServers(request, ['xtream']);
        const sample = await fetchXtreamVodFixture(request);

        const app = await launchElectronApp(dataDir);

        try {
            await addXtreamPortal(app.mainWindow, {
                password: xtreamSearchPassword,
                username: xtreamSearchUsername,
            });
            await waitForXtreamWorkspaceReady(app.mainWindow);
            await openWorkspaceSection(app.mainWindow, 'Movies');
            await expectPathname(
                app.mainWindow,
                /\/workspace\/xtreams\/[^/]+\/vod$/
            );

            await clickCategoryByNameExact(app.mainWindow, sample.categoryName);
            await expect(
                app.mainWindow
                    .locator('.category-content-layout mat-card')
                    .first()
            ).toBeVisible({ timeout: 20000 });
            const resolvedTitles = await resolveVisibleXtreamTitles(
                app.mainWindow,
                sample
            );
            await clickGridListCardByTitle(
                app.mainWindow,
                resolvedTitles.targetTitle
            );
            await expectPathname(
                app.mainWindow,
                /\/workspace\/xtreams\/[^/]+\/vod\/[^/]+\/[^/]+$/
            );
            await addCurrentDetailToFavorites(app.mainWindow);
            await goBackFromDetail(app.mainWindow);
            await expectPathname(
                app.mainWindow,
                /\/workspace\/xtreams\/[^/]+\/vod\/[^/]+$/
            );

            await clickGridListCardByTitle(
                app.mainWindow,
                resolvedTitles.controlTitle
            );
            await expectPathname(
                app.mainWindow,
                /\/workspace\/xtreams\/[^/]+\/vod\/[^/]+\/[^/]+$/
            );
            await addCurrentDetailToFavorites(app.mainWindow);
            await goBackFromDetail(app.mainWindow);
            await expectPathname(
                app.mainWindow,
                /\/workspace\/xtreams\/[^/]+\/vod\/[^/]+$/
            );

            await openWorkspaceSection(app.mainWindow, 'Favorites');
            await expectPathname(
                app.mainWindow,
                /\/workspace\/global-favorites$/
            );
            await expect(
                contentCardByTitle(
                    app.mainWindow,
                    resolvedTitles.targetTitle
                ).first()
            ).toBeVisible({ timeout: 20000 });
            await expect(
                contentCardByTitle(
                    app.mainWindow,
                    resolvedTitles.controlTitle
                ).first()
            ).toBeVisible({ timeout: 20000 });

            // C200 (Hugo, 29 Nov 2026 at 18:05: « Q2, oui »): with an Xtream
            // account active, the bar looks through the whole account and the
            // page's own field filters the favourites, by the same `q`.
            const pageField = app.mainWindow.getByTestId('page-list-search');
            await expect(pageField).toBeEnabled();
            await pageField.fill(resolvedTitles.targetTitle);

            await expectQueryParam(
                app.mainWindow,
                'q',
                resolvedTitles.targetTitle
            );
            await expectNoWorkspaceSearchScope(app.mainWindow);
            await expect(
                contentCardByTitle(
                    app.mainWindow,
                    resolvedTitles.targetTitle
                ).first()
            ).toBeVisible();
            await expect(
                contentCardByTitle(app.mainWindow, resolvedTitles.controlTitle)
            ).toHaveCount(0);
        } finally {
            await closeElectronApp(app);
        }
    });

    test('@search @stalker sends category search through Electron IPC on the VOD route', async ({
        dataDir,
        request,
    }) => {
        await resetMockServers(request, ['stalker']);
        const sample = await fetchStalkerCategoryFixture(request, 'vod');

        const app = await launchElectronApp(dataDir);

        try {
            await addStalkerPortal(app.mainWindow);
            await waitForStalkerCatalog(app.mainWindow);
            await clickCategoryById(app.mainWindow, sample.categoryId);
            await fillWorkspaceSearch(app.mainWindow, sample.targetTitle);

            await expectPathname(
                app.mainWindow,
                new RegExp(
                    `/workspace/stalker/[^/]+/vod/${escapeRegex(
                        sample.categoryId
                    )}$`
                )
            );
            await expectQueryParam(app.mainWindow, 'q', sample.targetTitle);
            await expectSearchCategory(app.mainWindow, sample.categoryName);
            await waitForPortalDebugEvent(app.mainWindow, {
                provider: 'stalker',
                operation: 'get_ordered_list',
                predicate: (event) => {
                    const requestPayload = event.request as {
                        params?: Record<string, string | number>;
                    };

                    return (
                        requestPayload.params?.['type'] === 'vod' &&
                        String(requestPayload.params?.['category']) ===
                            sample.categoryId &&
                        requestPayload.params?.['search'] === sample.targetTitle
                    );
                },
            });
            const contentLayout = app.mainWindow.locator(
                '.category-content-layout'
            );
            await expect(contentLayout).toContainText(
                flexibleTextPattern(sample.targetTitle)
            );
            await expect(contentLayout).not.toContainText(
                flexibleTextPattern(sample.controlTitle)
            );
            await clearCategoryWithPendingSearch(
                app.mainWindow,
                `${sample.targetTitle} pending`,
                'sidebar',
                undefined,
                'bar'
            );
            await expectPathname(
                app.mainWindow,
                /\/workspace\/stalker\/[^/]+\/vod$/
            );

            // C217 a (Hugo, 29 Nov 2026 at 23:20: « Choix 217A »): « Recherche
            // avancée » left « ⋯ » with R3 (20:15); the bar is the door, as on
            // an Xtream account — Enter opens the portal's whole search. (Its
            // own test until the test hunt of 22 Dec 2026: the same portal and
            // sample, one launch instead of two.)
            await openWorkspaceSection(app.mainWindow, 'Movies');
            await expectPathname(
                app.mainWindow,
                /\/workspace\/stalker\/[^/]+\/vod(\/|$)/
            );
            await expectNoWorkspaceSearchScope(app.mainWindow);
            // The category search above asked the portal for the same term:
            // from here on, only what the whole-portal search asks counts.
            await app.mainWindow.evaluate(() => {
                window.__portalDebugEvents = [];
            });

            await fillWorkspaceSearch(app.mainWindow, sample.targetTitle, {
                submit: true,
            });

            await expectPathname(
                app.mainWindow,
                /\/workspace\/stalker\/[^/]+\/search$/
            );
            await expectQueryParam(app.mainWindow, 'kind', 'vod');
            await expectQueryParam(app.mainWindow, 'q', sample.targetTitle);
            await waitForPortalDebugEvent(app.mainWindow, {
                provider: 'stalker',
                operation: 'get_ordered_list',
                predicate: (event) => {
                    const requestPayload = event.request as {
                        params?: Record<string, string | number>;
                    };

                    return (
                        requestPayload.params?.['type'] === 'vod' &&
                        requestPayload.params?.['search'] === sample.targetTitle
                    );
                },
            });
            await expect(
                contentCardByTitle(app.mainWindow, sample.targetTitle).first()
            ).toBeVisible({ timeout: 20000 });
            await contentCardByTitle(app.mainWindow, sample.targetTitle)
                .first()
                .click();
            await expect(
                app.mainWindow.locator('app-content-hero')
            ).toContainText(flexibleTextPattern(sample.targetTitle), {
                timeout: 20000,
            });
            await playCurrentDetail(app.mainWindow);
            await expectInlinePlayerWithoutDialog(app.mainWindow);
        } finally {
            await closeElectronApp(app);
        }
    });

    test('@search @stalker sends category search through Electron IPC on the series route', async ({
        dataDir,
        request,
    }) => {
        await resetMockServers(request, ['stalker']);
        const sample = await fetchStalkerCategoryFixture(request, 'series');

        const app = await launchElectronApp(dataDir);

        try {
            await addStalkerPortal(app.mainWindow);
            await waitForStalkerCatalog(app.mainWindow);
            await openWorkspaceSection(app.mainWindow, 'Series');
            await expectPathname(
                app.mainWindow,
                /\/workspace\/stalker\/[^/]+\/series$/
            );
            await clickCategoryById(app.mainWindow, sample.categoryId);
            await fillWorkspaceSearch(app.mainWindow, sample.targetTitle);

            await expectPathname(
                app.mainWindow,
                new RegExp(
                    `/workspace/stalker/[^/]+/series/${escapeRegex(
                        sample.categoryId
                    )}$`
                )
            );
            await expectQueryParam(app.mainWindow, 'q', sample.targetTitle);
            await expectSearchCategory(app.mainWindow, sample.categoryName);
            await waitForPortalDebugEvent(app.mainWindow, {
                provider: 'stalker',
                operation: 'get_ordered_list',
                predicate: (event) => {
                    const requestPayload = event.request as {
                        params?: Record<string, string | number>;
                    };

                    return (
                        requestPayload.params?.['type'] === 'series' &&
                        String(requestPayload.params?.['category']) ===
                            sample.categoryId &&
                        requestPayload.params?.['search'] === sample.targetTitle
                    );
                },
            });
            const contentLayout = app.mainWindow.locator(
                '.category-content-layout'
            );
            await expect(contentLayout).toContainText(
                flexibleTextPattern(sample.targetTitle)
            );
            await expect(contentLayout).not.toContainText(
                flexibleTextPattern(sample.controlTitle)
            );
        } finally {
            await closeElectronApp(app);
        }
    });

    // The ITV list search and the favorites search start from the same
    // portal, sample and category: one launch (the test hunt, 22 Dec 2026).
    test('@search @stalker searches the complete channel list on ITV routes, then playlist favorites from the workspace header', async ({
        dataDir,
        request,
    }) => {
        await resetMockServers(request, ['stalker']);
        const sample = await fetchStalkerCategoryFixture(request, 'itv');
        const itvQuery = createUniquePrefix(
            sample.targetTitle,
            sample.controlTitle
        );

        const app = await launchElectronApp(dataDir);

        try {
            await addStalkerPortal(app.mainWindow);
            await waitForStalkerCatalog(app.mainWindow);
            await app.mainWindow
                .getByRole('link', { name: 'Live TV', exact: true })
                .click();
            await expectPathname(
                app.mainWindow,
                /\/workspace\/stalker\/[^/]+\/itv$/
            );
            await clickCategoryById(app.mainWindow, sample.categoryId);
            await expect(
                channelItemByTitle(app.mainWindow, sample.targetTitle).first()
            ).toBeVisible({ timeout: 20000 });
            await expect(
                channelItemByTitle(app.mainWindow, sample.controlTitle).first()
            ).toBeVisible({ timeout: 20000 });
            await toggleFavoriteForChannel(app.mainWindow, sample.targetTitle);
            await toggleFavoriteForChannel(app.mainWindow, sample.controlTitle);

            await fillWorkspaceSearch(app.mainWindow, itvQuery);

            await expectPathname(
                app.mainWindow,
                /\/workspace\/stalker\/[^/]+\/itv$/
            );
            await expectQueryParam(app.mainWindow, 'q', itvQuery);
            await expectSearchCategory(app.mainWindow, sample.categoryName);
            // Entering Live TV preloads the COMPLETE channel list (Ministra
            // get_all_channels), so search runs locally over every channel:
            // no portal-side search request, and no "Loaded channels only"
            // degraded hint.
            await waitForPortalDebugEvent(app.mainWindow, {
                provider: 'stalker',
                operation: 'get_all_channels',
                predicate: (event) => {
                    const requestPayload = event.request as {
                        params?: Record<string, string | number>;
                    };

                    return requestPayload.params?.['type'] === 'itv';
                },
            });
            await expectNoWorkspaceSearchStatus(app.mainWindow);
            await expect(
                channelItemByTitle(app.mainWindow, sample.targetTitle).first()
            ).toBeVisible();
            await expect(
                channelItemByTitle(app.mainWindow, sample.controlTitle)
            ).toHaveCount(0);
            // Emptied, the field stays unfolded over the bar while it holds the
            // focus, and « Global favorites » stays under "More": left, it
            // folds and the tab comes back.
            await fillWorkspaceSearch(app.mainWindow, '');
            await app.mainWindow
                .locator('#workspace-shell-search-input')
                .blur();

            await openWorkspaceSection(app.mainWindow, 'Favorites');
            await expectPathname(
                app.mainWindow,
                /\/workspace\/global-favorites$/
            );
            await expect(
                channelItemByTitle(app.mainWindow, sample.targetTitle).first()
            ).toBeVisible({ timeout: 20000 });
            await expect(
                channelItemByTitle(app.mainWindow, sample.controlTitle).first()
            ).toBeVisible({ timeout: 20000 });

            await fillWorkspaceSearch(app.mainWindow, sample.targetTitle);

            await expectQueryParam(app.mainWindow, 'q', sample.targetTitle);
            await expectNoWorkspaceSearchScope(app.mainWindow);
            await expect(
                channelItemByTitle(app.mainWindow, sample.targetTitle).first()
            ).toBeVisible();
            await expect(
                channelItemByTitle(app.mainWindow, sample.controlTitle)
            ).toHaveCount(0);
        } finally {
            await closeElectronApp(app);
        }
    });
});

/**
 * The category the search runs in, now that the bar writes none (C61 1 B):
 * the column's current category, or none for every item.
 */
async function expectSearchCategory(
    page: Page,
    categoryName: string | null
): Promise<void> {
    await expectNoWorkspaceSearchScope(page);
    const current = page.locator(
        'app-workspace-context-panel .category-item[aria-current="true"]:visible'
    );
    if (categoryName === null) {
        await expect(current).toHaveCount(0);
        return;
    }
    await expect(current).toHaveCount(1);
    await expect(current).toContainText(categoryName);
}

/**
 * Leaves the category with a term still on its way (C61 1 B): typed in the
 * list's own field on Xtream's Films and Series, in the bar elsewhere; left
 * by the column's « All » or by its current category — the chip's clear,
 * gone, did the same (`clearCategoryScope`).
 */
async function clearCategoryWithPendingSearch(
    page: Page,
    term: string,
    origin: 'all' | 'sidebar',
    continuedTerm?: string,
    field: 'list' | 'bar' = 'list'
): Promise<void> {
    const selector =
        origin === 'all'
            ? 'app-workspace-context-panel [data-test-id="context-show-all"]'
            : 'app-workspace-context-panel .category-item[aria-current="true"]';
    const input = page.locator(
        field === 'list' ? catalogListSearchSelector : headerSearchSelector
    );
    await input.evaluate(
        (element, options) => {
            if (!(element instanceof HTMLInputElement)) {
                throw new Error('Workspace search input is missing.');
            }
            const target = Array.from(
                document.querySelectorAll<HTMLButtonElement>(options.selector)
            ).find((button) => button.checkVisibility());
            if (!target) {
                throw new Error('Category-clearing control is missing.');
            }
            // Both events share one task so clearing cannot outrun a slow
            // Playwright round trip and accidentally wait out the debounce.
            element.value = options.term;
            element.dispatchEvent(new Event('input', { bubbles: true }));
            target.click();
            if (options.continuedTerm !== undefined) {
                element.value = options.continuedTerm;
                element.dispatchEvent(new Event('input', { bubbles: true }));
            }
        },
        { term, selector, continuedTerm }
    );
    const expected = continuedTerm ?? term;
    await expectQueryParam(page, 'q', expected.trim());
    await expect(input).toHaveValue(expected);
}

async function fetchXtreamVodFixture(
    request: APIRequestContext
): Promise<XtreamVodFixture> {
    return fetchXtreamFixture(request, {
        categoriesAction: 'get_vod_categories',
        itemsAction: 'get_vod_streams',
    });
}

async function fetchXtreamLiveFixture(
    request: APIRequestContext
): Promise<XtreamVodFixture> {
    return fetchXtreamFixture(request, {
        categoriesAction: 'get_live_categories',
        itemsAction: 'get_live_streams',
    });
}

async function fetchXtreamSeriesFixture(
    request: APIRequestContext
): Promise<XtreamVodFixture> {
    return fetchXtreamFixture(request, {
        categoriesAction: 'get_series_categories',
        itemsAction: 'get_series',
    });
}

async function fetchXtreamFixture(
    request: APIRequestContext,
    options: {
        categoriesAction: string;
        itemsAction: string;
    }
): Promise<XtreamVodFixture> {
    const { categoriesAction, itemsAction } = options;
    const categories = await fetchJson<XtreamCategory[]>(
        request,
        `${xtreamMockServer}/player_api.php?action=${encodeURIComponent(
            categoriesAction
        )}&username=${encodeURIComponent(
            xtreamSearchUsername
        )}&password=${encodeURIComponent(xtreamSearchPassword)}`
    );
    if (categories.length === 0) {
        throw new Error(
            `Xtream mock server returned no categories for ${categoriesAction}.`
        );
    }
    let fallbackFixture: XtreamVodFixture | null = null;

    for (const category of categories) {
        const items = await fetchJson<XtreamVodStream[]>(
            request,
            `${xtreamMockServer}/player_api.php?action=${encodeURIComponent(
                itemsAction
            )}&username=${encodeURIComponent(
                xtreamSearchUsername
            )}&password=${encodeURIComponent(
                xtreamSearchPassword
            )}&category_id=${encodeURIComponent(category.category_id)}`
        );
        const fixture = buildXtreamVodFixture(category, items);

        if (!fixture) {
            continue;
        }

        if (!fallbackFixture) {
            fallbackFixture = fixture;
        }

        if (isStableXtreamSearchTitle(fixture.targetTitle)) {
            return fixture;
        }
    }

    if (fallbackFixture) {
        return fallbackFixture;
    }

    throw new Error(
        `Xtream mock server returned no usable fixture for ${itemsAction}.`
    );
}

function buildXtreamVodFixture(
    category: XtreamCategory,
    items: XtreamVodStream[]
): XtreamVodFixture | null {
    try {
        const distinctItems = items.filter((item, index, allItems) => {
            const title = getXtreamTitle(item);
            if (!title) {
                return false;
            }

            return (
                allItems.findIndex(
                    (candidate) =>
                        normalizeSearchText(getXtreamTitle(candidate)) ===
                        normalizeSearchText(title)
                ) === index
            );
        });
        const [targetItem, controlItem] = pickDistinctItems(
            distinctItems,
            getXtreamTitle,
            isStableXtreamSearchTitle
        );
        const itemId = getXtreamItemId(targetItem);

        if (!itemId) {
            return null;
        }

        return {
            candidateTitles: distinctItems.map((item) => getXtreamTitle(item)),
            categoryId: String(category.category_id),
            categoryName: category.category_name,
            controlTitle: getXtreamTitle(controlItem),
            itemId,
            targetTitle: getXtreamTitle(targetItem),
        };
    } catch {
        return null;
    }
}

async function fetchStalkerCategoryFixture(
    request: APIRequestContext,
    type: 'itv' | 'series' | 'vod'
): Promise<StalkerCategoryFixture> {
    const categoriesResponse = await fetchJson<
        StalkerProxyPayload<StalkerCategory[]>
    >(
        request,
        buildStalkerProxyUrl('get_categories', {
            type,
        })
    );
    const category = categoriesResponse.payload.js[0];

    if (!category) {
        throw new Error(`Stalker mock server returned no ${type} categories.`);
    }

    const itemsResponse = await fetchJson<
        StalkerProxyPayload<StalkerOrderedList<StalkerContentItem>>
    >(
        request,
        buildStalkerProxyUrl('get_ordered_list', {
            category: category.id,
            p: '1',
            type,
        })
    );
    const items = itemsResponse.payload.js.data ?? [];
    const [targetItem, controlItem] = pickDistinctItems(items, getStalkerTitle);

    return {
        categoryId: String(category.id),
        categoryName: category.title,
        controlTitle: getStalkerTitle(controlItem),
        targetTitle: getStalkerTitle(targetItem),
    };
}

async function fetchJson<T>(
    request: APIRequestContext,
    url: string
): Promise<T> {
    const response = await request.get(url);

    expect(response.ok()).toBeTruthy();

    return (await response.json()) as T;
}

function buildStalkerProxyUrl(
    action: string,
    params: Record<string, string>
): string {
    const searchParams = new URLSearchParams({
        action,
        macAddress: defaultStalkerMacAddress,
        url: `${stalkerMockServer}/portal.php`,
        ...params,
    });

    return `${stalkerMockServer}/stalker?${searchParams.toString()}`;
}

function loadM3uSearchFixture(): M3uSearchFixture {
    const items = parseM3uFixture(m3uFixturePath);
    const groups = items.reduce<Map<string, M3uFixtureItem[]>>((acc, item) => {
        const existing = acc.get(item.groupTitle) ?? [];
        existing.push(item);
        acc.set(item.groupTitle, existing);
        return acc;
    }, new Map<string, M3uFixtureItem[]>());

    const groupedSample = [...groups.entries()].find(
        ([groupTitle, channels]) =>
            groupTitle.length > 0 && channels.length >= 2
    );

    if (!groupedSample) {
        throw new Error(
            'Expected the M3U fixture to contain at least one group with two channels.'
        );
    }

    const [groupTitle, groupedChannels] = groupedSample;
    const [sibling, target] = groupedChannels;
    const control = items.find((item) => item.groupTitle !== groupTitle);

    if (!target || !sibling || !control) {
        throw new Error(
            'Expected the M3U fixture to contain both grouped and cross-group channels.'
        );
    }

    return {
        controlTitle: control.name,
        groupTitle,
        siblingTitle: sibling.name,
        targetTitle: target.name,
    };
}

function parseM3uFixture(filePath: string): M3uFixtureItem[] {
    const content = readFileSync(filePath, 'utf8');
    const items: M3uFixtureItem[] = [];
    const lines = content.split(/\r?\n/);
    let pending:
        | {
              groupTitle: string;
              name: string;
          }
        | undefined;

    for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line) {
            continue;
        }

        if (line.startsWith('#EXTINF:')) {
            const groupTitle =
                line.match(/group-title="([^"]*)"/)?.[1]?.trim() ?? '';
            const name = line.split(',').at(-1)?.trim() ?? '';

            pending = {
                groupTitle,
                name,
            };
            continue;
        }

        if (!pending || line.startsWith('#')) {
            continue;
        }

        items.push({
            ...pending,
            url: line,
        });
        pending = undefined;
    }

    return items.filter((item) => item.name.length > 0);
}

async function clickCategoryById(
    page: Page,
    categoryId: string
): Promise<void> {
    const category = page.locator(
        `app-workspace-context-panel .category-item[data-category-id="${categoryId}"]:visible`
    );

    await expect(category.first()).toBeVisible();
    await category.first().click();
    await expect
        .poll(async () => {
            const pathname = new URL(page.url()).pathname;
            const isSelected =
                (await category.first().getAttribute('aria-current')) ===
                'true';

            return (
                isSelected ||
                pathname.endsWith(`/${categoryId}`) ||
                pathname.includes(`/${categoryId}/`)
            );
        })
        .toBe(true);
}

async function clickCategoryByNameExact(
    page: Page,
    categoryName: string
): Promise<void> {
    const categories = page
        .locator('app-workspace-context-panel .category-item:visible')
        .filter({
            has: page.locator('.nav-item-label', {
                hasText: new RegExp(`^\\s*${escapeRegex(categoryName)}\\s*$`),
            }),
        });
    const category = await pickPreferredCategory(categories);

    await expect(category).toBeVisible();
    await expect(category).toBeEnabled();
    await category.scrollIntoViewIfNeeded();
    const categoryId =
        (await category.getAttribute('data-category-id'))?.trim() ?? '';
    await category.click();
    const selectedCategory =
        categoryId.length > 0
            ? page
                  .locator(
                      `app-workspace-context-panel .category-item[data-category-id="${categoryId}"]:visible`
                  )
                  .first()
            : category;
    await expect(selectedCategory).toHaveAttribute('aria-current', 'true', {
        timeout: 20000,
    });
}

async function openWorkspaceSection(page: Page, label: string): Promise<void> {
    if (label === 'Favorites') {
        await openGlobalFavorites(page);
        return;
    }

    // The old Aurora's top bar (`189020f69`): a screen it has a tab for, or
    // an account page under "More" ("Groups" of a playlist).
    await openBarTab(page, label);
}

async function waitForXtreamWorkspaceReady(page: Page): Promise<void> {
    await waitForXtreamCatalog(page);
}

function groupPanelHeader(page: Page, groupTitle: string) {
    return page.locator('.group-nav-item').filter({
        hasText: flexibleTextPattern(groupTitle),
    });
}

async function ensureGroupSelected(
    page: Page,
    groupTitle: string
): Promise<void> {
    const header = groupPanelHeader(page, groupTitle).first();

    await expect(header).toBeVisible();

    if ((await header.getAttribute('aria-current')) !== 'true') {
        await header.click();
    }
}

function xtreamSearchResultCards(page: Page) {
    return page.locator('app-search-results .results-grid .content-card');
}

/** Where the search's results are: the first film or series shown whole. */
function searchResultsPlace(page: Page) {
    return page.locator('app-search-results').evaluate((results) => {
        const box = results.querySelector('.results-container') as HTMLElement;
        const { top, bottom } = box.getBoundingClientRect();
        const cards = [...box.querySelectorAll('.results-grid .content-card')];
        const index = cards.findIndex((card) => {
            const place = card.getBoundingClientRect();
            return (
                place.top >= top &&
                place.bottom <= bottom &&
                !card.querySelector('.type-badge.live')
            );
        });
        return {
            index,
            scrollTop: Math.round(box.scrollTop),
            title: cards[index]
                ?.querySelector('[role="button"]')
                ?.getAttribute('aria-label'),
        };
    });
}

/** Goes down the results with the wheel, past the first 20, and stops. */
async function wheelDownResults(page: Page) {
    await page.locator('app-search-results .results-container').hover();
    await expect
        .poll(
            async () => {
                await page.mouse.wheel(0, 700);
                return (await searchResultsPlace(page)).index;
            },
            { intervals: [150], timeout: 30_000 }
        )
        .toBeGreaterThan(20);
    let place = await searchResultsPlace(page);
    await expect
        .poll(
            async () => {
                const before = place;
                place = await searchResultsPlace(page);
                return place.index >= 0 && place.scrollTop === before.scrollTop;
            },
            { intervals: [300] }
        )
        .toBe(true);
    return place;
}

function liveChannelSidebar(page: Page) {
    return page.locator('app-live-stream-layout .sidebar');
}

/** A tile of the live root's grid (C70 A: the search filters them in place). */
function liveTileByTitle(page: Page, title: string) {
    return page
        .locator('app-grid-list.live-all-items-grid mat-card')
        .filter({ hasText: flexibleTextPattern(title) });
}

function gridListCardByTitle(page: Page, title: string) {
    return page.locator('.category-content-layout mat-card').filter({
        has: page.locator('.title', {
            hasText: flexibleTextPattern(title),
        }),
    });
}

async function clickGridListCardByTitle(
    page: Page,
    title: string
): Promise<void> {
    const card = gridListCardByTitle(page, title).first();

    await expect(card).toBeVisible({ timeout: 20000 });
    await card.click();
}

function contentCardByTitle(page: Page, title: string) {
    return page.locator('app-content-card').filter({
        has: page.locator('h3', {
            hasText: flexibleTextPattern(title),
        }),
    });
}

async function resolveVisibleXtreamTitles(
    page: Page,
    fixture: XtreamVodFixture
): Promise<{
    controlTitle: string;
    targetTitle: string;
}> {
    const visibleTitles = (
        await page
            .locator('.category-content-layout mat-card .title')
            .allTextContents()
    )
        .map((title) => title.trim())
        .filter((title) => title.length > 0);
    const matchedTitles = fixture.candidateTitles
        .map((title) => {
            const normalizedTitle = normalizeSearchText(title);
            return (
                visibleTitles.find(
                    (visibleTitle) =>
                        normalizeSearchText(visibleTitle) === normalizedTitle
                ) ?? null
            );
        })
        .filter((title): title is string => Boolean(title));
    const uniqueMatchedTitles = [...new Set(matchedTitles)];

    if (uniqueMatchedTitles.length < 2) {
        throw new Error(
            `Expected at least two visible Xtream titles from fixture candidates ${fixture.candidateTitles.join(
                ', '
            )}, but found ${visibleTitles.join(', ')}`
        );
    }

    return {
        controlTitle: uniqueMatchedTitles[1],
        targetTitle: uniqueMatchedTitles[0],
    };
}

async function expectXtreamRootCatalogSearch(
    page: Page,
    options: {
        pathPattern: RegExp;
        sample: XtreamVodFixture;
        sectionLabel: string;
    }
): Promise<void> {
    await openWorkspaceSection(page, options.sectionLabel);
    await expectPathname(page, options.pathPattern);
    await fillCatalogListSearch(page, options.sample.targetTitle);

    await expectPathname(page, options.pathPattern);
    await expectQueryParam(page, 'q', options.sample.targetTitle);
    await expectSearchCategory(page, null);
    // The bar keeps its own term: the account's search, not the list's.
    await expect(page.locator(headerSearchSelector)).toHaveValue('');
    const contentLayout = page.locator('.category-content-layout');
    await expect(contentLayout).toContainText(
        flexibleTextPattern(options.sample.targetTitle),
        { timeout: 20000 }
    );
    await expect(contentLayout).not.toContainText(
        flexibleTextPattern(options.sample.controlTitle)
    );
}

// By accessible name, not class plus visible text: the Xtream movie detail's
// favorite control is an icon-only button whose label lives in aria-label,
// while series and Stalker details still use the labeled variant.
async function addCurrentDetailToFavorites(page: Page): Promise<void> {
    const addButton = page
        .getByRole('button', { name: /add to favorites/i })
        .first();

    await expect(addButton).toBeVisible({ timeout: 20000 });
    await addButton.click();
    await expect(
        page.getByRole('button', { name: /remove from favorites/i }).first()
    ).toBeVisible({ timeout: 20000 });
}

async function goBackFromDetail(page: Page): Promise<void> {
    // Return to the list: the header's Back is route-level in browse and
    // watch alike (closing the player is the bar's own Close button).
    const backButton = page.getByTestId('workspace-header-back');

    await expect(backButton).toBeVisible({ timeout: 20000 });
    await backButton.click();
}

async function playCurrentDetail(page: Page): Promise<void> {
    const playButton = page.locator('button.play-btn').first();

    await expect(playButton).toBeVisible({ timeout: 20000 });
    await playButton.click();
}

async function expectInlinePlayerWithoutDialog(page: Page): Promise<void> {
    await expect(
        page.locator('app-portal-inline-player app-web-player-view').first()
    ).toBeVisible({ timeout: 20000 });
    await expect(
        page.locator('mat-dialog-container app-web-player-view')
    ).toHaveCount(0);
}

async function pickPreferredCategory(categories: Locator): Promise<Locator> {
    const count = await categories.count();
    let fallback = categories.first();

    for (let index = 0; index < count; index += 1) {
        const candidate = categories.nth(index);

        if (!(await candidate.isVisible())) {
            continue;
        }

        fallback = candidate;

        const countText =
            (await candidate.locator('.item-count').first().textContent()) ??
            '';
        const itemCount = Number.parseInt(countText.trim(), 10);

        if (Number.isFinite(itemCount) && itemCount > 0) {
            return candidate;
        }
    }

    return fallback;
}

async function performXtreamPlaylistSearch(
    page: Page,
    queries: string[]
): Promise<string> {
    for (let attempt = 0; attempt < 3; attempt += 1) {
        for (const query of queries) {
            await fillWorkspaceSearch(page, query, {
                submit: true,
            });
            await expectPathname(page, /\/workspace\/xtreams\/[^/]+\/search$/);
            await expectQueryParam(page, 'q', query);

            try {
                await expect(xtreamSearchResultCards(page).first()).toBeVisible(
                    {
                        timeout: 5000,
                    }
                );
                return query;
            } catch {
                // Try the next candidate token.
            }
        }

        if (attempt < 2) {
            await page.waitForTimeout(1500);
        }
    }

    throw new Error(
        `Expected Xtream playlist search to return results for at least one candidate query: ${queries.join(
            ', '
        )}`
    );
}

function channelItemByTitle(page: Page, title: string) {
    const row = page.getByTestId('channel-item').filter({
        has: page.locator('.channel-name', {
            hasText: flexibleTextPattern(title),
        }),
    });
    // Favourites' « Tout » draws its channels as tiles, filtered by the
    // same search as the list (T14 F4); so does an M3U playlist while
    // nothing plays (3R-ECRANS-IPTVNATOR-M3U-STALKER-F5).
    const tile = page
        .locator(
            'app-unified-favorites-families mat-card.grid-card--tile, app-m3u-live-tiles mat-card.grid-card--tile'
        )
        .and(page.getByTitle(flexibleTextPattern(title)));
    return row.or(tile);
}

async function toggleFavoriteForChannel(
    page: Page,
    title: string
): Promise<void> {
    const item = channelItemByTitle(page, title).first();

    await expect(item).toBeVisible();
    await item.hover();
    const favoriteButton = item.locator(CHANNEL_STAR).first();

    await expect(favoriteButton).toBeVisible();
    await favoriteButton.click();
    // Said on the star itself, on a tile as on a row.
    await expect(favoriteButton).toHaveAttribute('aria-pressed', 'true');
}

function getXtreamTitle(item: XtreamVodStream): string {
    return `${item.title ?? item.name ?? ''}`.trim();
}

function getXtreamItemId(item: XtreamVodStream): string {
    return String(
        item.xtream_id ?? item.series_id ?? item.stream_id ?? item.id ?? ''
    ).trim();
}

function getStalkerTitle(item: StalkerContentItem): string {
    return `${item.o_name ?? item.name ?? ''}`.trim();
}

function pickDistinctItems<T>(
    items: T[],
    getTitle: (item: T) => string,
    preferredTitle?: (title: string) => boolean
): [T, T] {
    const titledItems = items.filter((item) => getTitle(item).length > 0);
    const preferredItems = preferredTitle
        ? titledItems.filter((item) => preferredTitle(getTitle(item)))
        : titledItems;
    const target = (preferredItems[0] ?? titledItems[0]) as T | undefined;

    if (!target) {
        throw new Error('Expected at least two items with distinct titles.');
    }

    const control =
        preferredItems.find((item) => getTitle(item) !== getTitle(target)) ??
        titledItems.find((item) => getTitle(item) !== getTitle(target));

    if (!control) {
        throw new Error('Expected at least two items with distinct titles.');
    }

    return [target, control];
}

function createUniquePrefix(targetTitle: string, controlTitle: string): string {
    const normalizedControl = controlTitle.toLowerCase();
    const trimmedTarget = targetTitle.trim();

    for (let length = 3; length <= trimmedTarget.length; length += 1) {
        const candidate = trimmedTarget.slice(0, length).trim();
        if (candidate.length < 3) {
            continue;
        }

        if (!normalizedControl.includes(candidate.toLowerCase())) {
            return candidate;
        }
    }

    return trimmedTarget;
}

function createUniqueSearchToken(
    targetTitle: string,
    controlTitle: string
): string {
    const normalizedControl = normalizeSearchText(controlTitle);
    const targetWords = normalizeSearchText(targetTitle)
        .split(/\s+/)
        .filter((word) => word.length >= 3);

    for (const word of targetWords) {
        if (!normalizedControl.includes(word)) {
            return word;
        }
    }

    return createUniquePrefix(
        normalizeSearchText(targetTitle),
        normalizeSearchText(controlTitle)
    );
}

function buildXtreamSearchQueries(
    targetTitle: string,
    controlTitle: string
): string[] {
    const normalizedTarget = normalizeSearchText(targetTitle);
    const normalizedControl = normalizeSearchText(controlTitle);
    const queries = new Set<string>();

    queries.add(createUniqueSearchToken(targetTitle, controlTitle));

    for (const word of normalizedTarget.split(/\s+/)) {
        if (word.length < 3) {
            continue;
        }

        if (!normalizedControl.includes(word)) {
            queries.add(word);
        }
    }

    for (const word of normalizedTarget.split(/\s+/)) {
        if (word.length >= 3) {
            queries.add(word);
        }
    }

    queries.add(normalizedTarget);

    return [...queries].filter((query) => query.trim().length >= 3);
}

function normalizeSearchText(value: string): string {
    return value
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, ' ')
        .trim();
}

function isStableXtreamSearchTitle(title: string): boolean {
    return (
        /^[a-z0-9 ]+$/i.test(title.trim()) &&
        normalizeSearchText(title)
            .split(/\s+/)
            .some((word) => word.length >= 3)
    );
}

function escapeRegex(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function flexibleTextPattern(value: string): RegExp {
    return new RegExp(
        value
            .trim()
            .split(/\s+/)
            .map((part) => escapeRegex(part))
            .join('\\s+')
    );
}

async function expectPathname(page: Page, pattern: RegExp): Promise<void> {
    await expect.poll(() => new URL(page.url()).pathname).toMatch(pattern);
}

async function expectQueryParam(
    page: Page,
    name: string,
    value: string
): Promise<void> {
    await expect
        .poll(() => new URL(page.url()).searchParams.get(name))
        .toBe(value);
}

async function expectQueryParamAbsent(page: Page, name: string): Promise<void> {
    await expect
        .poll(() => new URL(page.url()).searchParams.has(name))
        .toBe(false);
}
