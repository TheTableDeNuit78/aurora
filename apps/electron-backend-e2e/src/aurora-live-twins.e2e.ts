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
    test('shows it once, and its categories count it once', async ({
        dataDir,
        request,
    }, testInfo) => {
        test.setTimeout(240_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        try {
            await page.setViewportSize({ width: 1600, height: 900 });
            await openJumelles(page);

            // Eight channels, five names; CANAL+ HD and 4K are two. (A tile
            // says the « FR - » tag as « FR ».)
            await expect
                .poll(() => tileNames(page), { timeout: 30_000 })
                .toEqual([
                    'FR CANAL+ 4K',
                    'FR CANAL+ HD',
                    'FR FRANCE 2',
                    'FR M6',
                    'FR TF1',
                ]);
            await expect.poll(() => resultCount(page)).toBe(5);
            await page.mouse.move(0, 0);
            await page.screenshot({
                path: testInfo.outputPath('direct-jumelles-tout.png'),
            });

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
        } finally {
            await closeElectronApp(app);
        }
    });

    test('plays a twin’s stream when the channel’s own is down', async ({
        dataDir,
        request,
    }, testInfo) => {
        test.setTimeout(240_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        const streams: { id: string; status: number }[] = [];
        page.on('response', (response) => {
            const path = new URL(response.url()).pathname;
            if (path.startsWith('/live/jumelles/jumelles/'))
                streams.push({
                    id: path.split('/').pop()?.split('.')[0] ?? '',
                    status: response.status(),
                });
        });
        try {
            await page.setViewportSize({ width: 1600, height: 900 });
            // The built-in player reads the provider's MPEG-TS itself.
            await configureLiveFormat(page, 'html5', 'ts');
            await openJumelles(page);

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

            // Defect (n), seen by the fifth window on 23 Nov 2026 at 05:07:
            // the guide's « All channels » listed each twin, where Direct
            // shows one tile. It lists the five channels Direct shows.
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
            await expect.poll(guideNames, { timeout: 30_000 }).toHaveLength(5);
            const names = await guideNames();
            expect(new Set(names).size).toBe(5);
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
