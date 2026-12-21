import type { Page } from '@playwright/test';
import {
    addStalkerPortal,
    addXtreamPortal,
    clickCategoryByNameExact,
    closeElectronApp,
    expect,
    importM3uPlaylistFromNativeDialog,
    launchElectronApp,
    openWorkspaceSection,
    resetMockServers,
    test,
    waitForM3uCatalog,
    waitForStalkerCatalog,
    waitForXtreamWorkspaceReady,
    writeTemporaryM3uFile,
    m3uChannels,
} from './electron-test-fixtures';
import { fetchXtreamEpgFixture } from './portal-mock-fixtures';

// 1-d (window 1, 27 Nov 2026): Direct's channel lists of an M3U playlist and
// of a Stalker portal have the old Aurora's 16px bar (direct.md « La barre de
// défilement (toutes) »), as Xtream's since 1.7 — 4.5 had left them the
// shared thin one (`.app-scrollbar`, 10px, `scrollbar-width: thin`). The
// favourite and recent views open only in the player's fullscreen panel:
// their sheets are kept by channel-list-scrollbar.spec.ts.
// Each box is made to show its bar (`overflow-y: scroll`, as
// aurora-pages-scrollbar.e2e.ts) and the width the bar takes is read.

/** The width the first visible `selector` gives its vertical bar. */
async function barOf(
    page: Page,
    selector: string
): Promise<{ width: number; raw: string }> {
    const box = page.locator(selector).first();
    await expect(box).toBeVisible({ timeout: 20_000 });
    const read = await box.evaluate((element: HTMLElement) => {
        const before = element.style.overflowY;
        element.style.overflowY = 'scroll';
        const style = getComputedStyle(element);
        const values = {
            offset: element.offsetWidth,
            client: element.clientWidth,
            left: style.borderLeftWidth,
            right: style.borderRightWidth,
        };
        element.style.overflowY = before;
        return values;
    });
    return {
        width:
            read.offset -
            read.client -
            parseFloat(read.left) -
            parseFloat(read.right),
        raw: JSON.stringify(read),
    };
}

const CHANNELS = ['News', 'Sports'].flatMap((group) =>
    Array.from({ length: 20 }, (_, index) => ({
        groupTitle: group,
        name: `${group} Channel ${index + 1}`,
        url: `https://streams.example.test/${group.toLowerCase()}-${index + 1}.m3u8`,
    }))
);

test('@electron @aurora @m3u Direct of an M3U playlist: its lists have the 16px bar (1-d)', async ({
    dataDir,
}) => {
    const app = await launchElectronApp(dataDir);
    const page = app.mainWindow;
    const measured: string[] = [];
    try {
        await page.setViewportSize({ width: 1600, height: 900 });
        const filePath = writeTemporaryM3uFile(
            dataDir,
            'live-lists-scrollbar.m3u',
            CHANNELS
        );
        await importM3uPlaylistFromNativeDialog(app, filePath);
        await waitForM3uCatalog(page);

        // « Toutes les chaînes »: the tiles, then the list beside the
        // channel that plays.
        const tiles = await barOf(
            page,
            'app-m3u-live-tiles app-grid-list.live-all-items-grid'
        );
        measured.push(`tiles: ${tiles.width}px`);
        expect.soft(tiles.width, `the tiles ${tiles.raw}`).toBe(16);
        await m3uChannels(page).first().click();

        const all = await barOf(
            page,
            'app-all-channels-view cdk-virtual-scroll-viewport.scroll-viewport'
        );
        measured.push(`all: ${all.width}px`);
        expect.soft(all.width, `all channels ${all.raw}`).toBe(16);

        await openWorkspaceSection(page, 'Groups');
        await page.locator('app-groups-view .group-nav-item').first().click();
        const group = await barOf(
            page,
            'app-groups-view cdk-virtual-scroll-viewport.groups-channels-viewport'
        );
        measured.push(`group: ${group.width}px`);
        expect.soft(group.width, `a group ${group.raw}`).toBe(16);
    } finally {
        test.info().annotations.push({
            type: 'measured',
            description: measured.join(' ; '),
        });
        await closeElectronApp(app);
    }
});

test('@electron @aurora @stalker Direct of a Stalker portal: its lists have the 16px bar (1-d)', async ({
    dataDir,
    request,
}) => {
    await resetMockServers(request, ['stalker']);
    const app = await launchElectronApp(dataDir);
    const page = app.mainWindow;
    const measured: string[] = [];
    try {
        await page.setViewportSize({ width: 1600, height: 900 });
        await addStalkerPortal(page);
        await waitForStalkerCatalog(page);
        // The portal lands on Movies; its channels live in the ITV layout,
        // which opens on all of them before any category is chosen.
        await page.getByRole('link', { name: /live|itv/i }).click();
        await page.waitForURL(/stalker.*itv/);

        const overview = await barOf(
            page,
            'app-stalker-itv-all-items app-grid-list.live-all-items-grid'
        );
        measured.push(`all: ${overview.width}px`);
        expect.soft(overview.width, `all channels ${overview.raw}`).toBe(16);

        await page.locator('.category-item').first().click();
        const list = await barOf(page, 'div.channels-list');
        measured.push(`beside the player: ${list.width}px`);
        expect.soft(list.width, `beside the player ${list.raw}`).toBe(16);
    } finally {
        test.info().annotations.push({
            type: 'measured',
            description: measured.join(' ; '),
        });
        await closeElectronApp(app);
    }
});

// The programme ribbon under Direct's player scrolls sideways only: its bar
// is the old 16px one, and the shared thin bar's forced vertical column
// (`overflow-y: scroll !important`, an empty 10px on its right) is gone.
test('@electron @aurora @xtream @epg Direct of an Xtream account: the programme ribbon has the 16px bar (1-d)', async ({
    dataDir,
    request,
}) => {
    await resetMockServers(request, ['xtream']);
    const fixture = await fetchXtreamEpgFixture(request, {
        username: 'epg',
        password: 'epg',
    });
    const app = await launchElectronApp(dataDir);
    const page = app.mainWindow;
    const measured: string[] = [];
    try {
        await page.setViewportSize({ width: 1600, height: 900 });
        await addXtreamPortal(page, {
            name: 'Ribbon scrollbar',
            username: 'epg',
            password: 'epg',
        });
        await waitForXtreamWorkspaceReady(page);
        await openWorkspaceSection(page, 'Live TV');
        await clickCategoryByNameExact(page, fixture.categoryName);
        await page
            .locator('app-live-stream-layout mat-card.grid-card--tile')
            .and(page.getByTitle(fixture.stream.name ?? '', { exact: true }))
            .first()
            .click();

        // The skeleton wears the ribbon's class too, and gives way to it:
        // measured once a programme block shows.
        const ribbon = page.locator(
            'app-epg-timeline div.epg-timeline__ribbon:not(.epg-timeline__ribbon--skeleton)'
        );
        await expect(
            ribbon.locator('.epg-timeline__block').first()
        ).toBeVisible({ timeout: 20_000 });
        const read = await ribbon.evaluate((element: HTMLElement) => {
            const style = getComputedStyle(element);
            const column =
                element.offsetWidth -
                element.clientWidth -
                parseFloat(style.borderLeftWidth) -
                parseFloat(style.borderRightWidth);
            const before = element.style.overflowX;
            element.style.overflowX = 'scroll';
            const bar =
                element.offsetHeight -
                element.clientHeight -
                parseFloat(style.borderTopWidth) -
                parseFloat(style.borderBottomWidth);
            element.style.overflowX = before;
            return { bar, column, overflowY: style.overflowY };
        });
        measured.push(
            `ribbon: bar ${read.bar}px, right column ${read.column}px`
        );
        expect.soft(read.bar, `the ribbon ${JSON.stringify(read)}`).toBe(16);
        expect.soft(read.column, `the ribbon ${JSON.stringify(read)}`).toBe(0);

        // The bar takes 6px more of the ribbon's height than the thin one,
        // and the programme blocks stretch over it (`top: 38px; bottom:
        // 18px`): each title still shows whole inside its block.
        const block = ribbon.locator('.epg-timeline__block').first();
        await expect(block).toBeVisible();
        const fit = await block.evaluate((element: HTMLElement) => {
            const box = element.getBoundingClientRect();
            const title = element
                .querySelector('.epg-timeline__block-title')
                ?.getBoundingClientRect();
            return {
                block: Math.round(box.height),
                titleBottom: title ? Math.round(box.bottom - title.bottom) : -1,
            };
        });
        measured.push(
            `a block: ${fit.block}px high, ${fit.titleBottom}px under its title`
        );
        expect.soft(fit.titleBottom, JSON.stringify(fit)).toBeGreaterThan(0);
        await page
            .locator('app-epg-timeline')
            .screenshot({ path: test.info().outputPath('ribbon.png') });
    } finally {
        test.info().annotations.push({
            type: 'measured',
            description: measured.join(' ; '),
        });
        await closeElectronApp(app);
    }
});
