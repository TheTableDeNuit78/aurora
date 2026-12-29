import type { Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    fillLiveSidebarListSearch,
    launchElectronApp,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import { readVisibleSidebarCategories } from './sidebar-categories.e2e-support';
import {
    configureLiveFormat,
    expectLiveFormatPlaying,
    liveChannels,
} from './xtream-live-format.fixture';

// ---------------------------------------------------------------------------
// Idea 3 (Hugo, 22 Nov 2026 at 14:56; the old Direct's D303): « les chaînes
// que le fournisseur envoie deux fois sous le même nom n'apparaissent qu'une
// fois ; si le flux tombe, le lecteur passe tout seul sur la jumelle ». The
// `jumelles` portal sends three « FR - FRANCE 2 » and two « FR - TF1 » over
// two categories of four, and the first FRANCE 2's own stream is down (404).
// Idea 44 (23 Dec 2026): its « CANAL+ HD » and « CANAL+ 4K », filed apart, are
// one line too, with a button that changes the version.
// ---------------------------------------------------------------------------

const rootTiles = (page: Page) =>
    page.locator('app-grid-list.live-all-items-grid mat-card.grid-card--tile');

/** The channel names the tiles carry, first part of their label. */
const tileNames = (page: Page) =>
    rootTiles(page).evaluateAll((tiles) =>
        tiles
            .map((tile) =>
                (tile.getAttribute('aria-label') ?? '').split(',')[0].trim()
            )
            .sort()
    );

/** The number « N résultat(s) » says, its thousands' spaces read away. */
async function resultCount(page: Page): Promise<number> {
    const text = await page.getByTestId('live-result-count').innerText();
    return Number(text.replace(/[^\d]/gu, ''));
}

/** The provider's categories (numeric ids), with their counts. */
async function providerCategories(page: Page) {
    return (await readVisibleSidebarCategories(page)).filter((category) =>
        /^\d+$/u.test(category.id)
    );
}

async function openJumelles(page: Page) {
    await addXtreamPortal(page, {
        username: 'jumelles',
        password: 'jumelles',
    });
    await waitForXtreamWorkspaceReady(page);
    await page.getByTestId('bar-tab-live').click();
    await expect(rootTiles(page).first()).toBeVisible({ timeout: 60_000 });
}

test.describe('Aurora: a channel sent twice under one name (idea 3)', () => {
    test('shows it once, its categories count it once, and plays a twin’s stream when the channel’s own is down', async ({
        dataDir,
        request,
    }, testInfo) => {
        test.setTimeout(240_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        try {
            await page.setViewportSize({ width: 1600, height: 900 });
            // The built-in player reads the provider's MPEG-TS itself.
            await configureLiveFormat(page, 'html5', 'ts');
            await openJumelles(page);

            // Eight rows, five names, four channels: CANAL+ HD and 4K are
            // one, its HD version first. (A tile says the « FR - » tag as
            // « FR ».)
            await expect
                .poll(() => tileNames(page), { timeout: 30_000 })
                .toEqual(['FR CANAL+ HD', 'FR FRANCE 2', 'FR M6', 'FR TF1']);
            await expect.poll(() => resultCount(page)).toBe(4);
            // The only button: the others have a single version.
            const tileVersion = rootTiles(page).getByTestId('channel-version');
            await expect(tileVersion).toHaveText(['HD']);
            await page.mouse.move(0, 0);
            await page.screenshot({
                path: testInfo.outputPath('direct-jumelles-tout.png'),
            });
            // Its menu opens under it and plays nothing by itself.
            const versionOptions = page.getByTestId('live-version-option');
            await tileVersion.click();
            await expect(versionOptions).toHaveText([
                '4K Catchup available — 3 days',
                'HD',
            ]);
            await expect(versionOptions.nth(1)).toHaveAttribute(
                'aria-checked',
                'true'
            );
            await page.screenshot({
                path: testInfo.outputPath('direct-version-menu.png'),
                animations: 'disabled',
            });
            await page.keyboard.press('Escape');
            await expect(versionOptions).toHaveCount(0);
            await expect(page.locator('app-web-player-view')).toHaveCount(0);

            // Within a category, a name once too: 3 of 4, then 4 of 4.
            await expect
                .poll(
                    async () =>
                        (await providerCategories(page)).map(
                            (category) => category.itemCount
                        ),
                    { timeout: 30_000 }
                )
                .toEqual([3, 4]);
            const [first, second] = await providerCategories(page);
            await page
                .locator(
                    `app-workspace-context-panel .category-item[data-category-id="${first.id}"]`
                )
                .click();
            await expect(liveChannels(page)).toHaveCount(3, {
                timeout: 30_000,
            });
            await page
                .locator(
                    `app-workspace-context-panel .category-item[data-category-id="${second.id}"]`
                )
                .click();
            await expect(liveChannels(page)).toHaveCount(4, {
                timeout: 30_000,
            });

            // The same category again gives every channel back.
            await page
                .locator(
                    `app-workspace-context-panel .category-item[data-category-id="${second.id}"]`
                )
                .click();
            await expect(rootTiles(page)).toHaveCount(4, {
                timeout: 30_000,
            });
            const streams: { id: string; status: number }[] = [];
            page.on('response', (response) => {
                const path = new URL(response.url()).pathname;
                if (path.startsWith('/live/jumelles/jumelles/'))
                    streams.push({
                        id: path.split('/').pop()?.split('.')[0] ?? '',
                        status: response.status(),
                    });
            });

            // One tile, the first FRANCE 2 sent (three before idea 3).
            await page
                .locator(
                    'app-grid-list.live-all-items-grid mat-card.grid-card--tile[aria-label^="FR FRANCE 2"]'
                )
                .first()
                .click();

            // Its own stream answers 404; a twin's, sent under the same
            // name, plays in its place, without a click.
            await expect
                .poll(() => streams, { timeout: 60_000 })
                .toContainEqual({ id: '10000', status: 404 });
            await expect
                .poll(
                    () =>
                        streams.some(
                            (stream) =>
                                ['10002', '10004'].includes(stream.id) &&
                                stream.status === 200
                        ),
                    { timeout: 90_000 }
                )
                .toBe(true);
            await expectLiveFormatPlaying(page, 'html5');
            await expect(
                page.locator('app-playback-diagnostic-panel')
            ).toHaveCount(0);
            await page.mouse.move(0, 0);
            await page.screenshot({
                path: testInfo.outputPath('direct-jumelle-reprend.png'),
            });

            // Idea 44: the 4K of CANAL+, filed in the other category, chosen
            // on its row beside the player: it plays, and the row, still in
            // its place, now says 4K.
            const rows = page.locator('app-channel-list-item');
            await expect(rows).toHaveCount(3);
            const canal = rows.filter({ hasText: 'FR - CANAL+' });
            const rowVersion = canal.getByTestId('channel-version');
            await expect(rowVersion).toHaveText('HD');
            await rowVersion.click();
            await versionOptions.filter({ hasText: '4K' }).click();
            await expect
                .poll(() => streams, { timeout: 60_000 })
                .toContainEqual({ id: '10005', status: 200 });
            await expectLiveFormatPlaying(page, 'html5');
            await expect(rowVersion).toHaveText('4K');
            await expect(rows).toHaveCount(3);
            await page.mouse.move(0, 0);
            await page.screenshot({
                path: testInfo.outputPath('direct-version-choisie.png'),
            });

            // DEFAUT-RECHERCHE-QUALITE-VERSION-CHOISIE (Hugo, 24 Dec 2026 at
            // 22:49): over every channel, « 4k » finds that 4K; the HD chosen
            // on the line found plays, and the line says it.
            await page
                .locator(
                    'app-workspace-context-panel .category-item[aria-current="true"]:visible'
                )
                .click();
            await expect(rows).toHaveCount(4);
            await fillLiveSidebarListSearch(page, '4k');
            await expect(rows).toHaveCount(1);
            await expect(rowVersion).toHaveText('4K');
            await rowVersion.click();
            await versionOptions.filter({ hasText: 'HD' }).click();
            await expect
                .poll(() => streams, { timeout: 60_000 })
                .toContainEqual({ id: '10003', status: 200 });
            await expectLiveFormatPlaying(page, 'html5');
            await page.mouse.move(0, 0);
            await page.screenshot({
                path: testInfo.outputPath('direct-recherche-version.png'),
            });
            await expect(rowVersion).toHaveText('HD');
            await expect(rows).toHaveCount(1);
            await fillLiveSidebarListSearch(page, '');

            // DEFAUT-BARRE-VERSION-SOUS-UN-MOT-LISTE-VIDE (25 Dec 2026): over
            // every channel, « m6 » typed on the left; the full screen's
            // list, with its own word, plays a channel « m6 » does not find.
            // Its category opened under « m6 », empty: the list stays.
            const chosenCategory = page.locator(
                'app-workspace-context-panel .category-item[aria-current="true"]:visible'
            );
            await chosenCategory.click();
            await expect(chosenCategory).toHaveCount(0);
            await fillLiveSidebarListSearch(page, 'm6');
            await expect(rows).toHaveCount(1);
            const inFullscreen = () =>
                page.evaluate(() => document.fullscreenElement !== null);
            await page.locator('app-web-player-view').hover();
            await page
                .getByRole('button', { name: 'Enter fullscreen' })
                .click();
            await expect.poll(inFullscreen).toBe(true);
            // The document has its full screen a frame before it says so; the app
            // hears C from then on, its list, still shut, on the page.
            const picturePanel = page.getByTestId('fullscreen-channel-panel');
            await expect(picturePanel).toBeAttached();
            await page.keyboard.press('c');
            await page
                .getByTestId('fullscreen-channel-panel-search')
                .fill('tf1');
            const pictureRows = picturePanel.getByTestId('channel-item');
            await expect(pictureRows).toHaveCount(1);
            await pictureRows.click();
            await expect
                .poll(() => streams, { timeout: 60_000 })
                .toContainEqual({ id: '10001', status: 200 });
            await expectLiveFormatPlaying(page, 'html5');
            await page.evaluate(() => document.exitFullscreen());
            await expect.poll(inFullscreen).toBe(false);
            await expect(pictureRows).toHaveCount(0);
            await page.mouse.move(0, 0);
            await page.screenshot({
                path: testInfo.outputPath('direct-plein-ecran-mot-garde.png'),
            });
            await expect(rows).toHaveCount(1);
            await expect(rows).toContainText('M6');
            await fillLiveSidebarListSearch(page, '');

            // Defect (n), seen by the fifth window on 23 Nov 2026 at 05:07:
            // the guide's « All channels » listed each twin, where Direct
            // shows one tile. It lists the four channels Direct shows.
            const shortcut = page.getByTestId('xtream-epg-guide');
            await expect(shortcut).toBeEnabled({ timeout: 30_000 });
            await shortcut.click();
            const guide = page.locator('app-epg-guide');
            await guide
                .getByRole('button', { name: 'Display', exact: true })
                .click();
            await page
                .getByRole('menuitem', { name: /^Channels shown: / })
                .click();
            await page
                .getByRole('menuitemradio', {
                    name: 'All channels',
                    exact: true,
                })
                .click();
            const guideNames = () =>
                guide
                    .locator('app-epg-guide-row .epg-guide-row__channel')
                    .evaluateAll((cells) =>
                        cells.map(
                            (cell) => cell.getAttribute('aria-label') ?? ''
                        )
                    );
            await expect.poll(guideNames, { timeout: 30_000 }).toHaveLength(4);
            const names = await guideNames();
            expect(new Set(names).size).toBe(4);
            expect(names.filter((name) => /FRANCE 2/u.test(name))).toHaveLength(
                1
            );
            await page.mouse.move(0, 0);
            await page.screenshot({
                path: testInfo.outputPath('guide-jumelles-tout.png'),
            });
        } finally {
            await closeElectronApp(app);
        }
    });
});
