import type { Page } from '@playwright/test';
import {
    addXtreamPortal,
    clickCategoryByNameExact,
    closeElectronApp,
    expect,
    launchElectronApp,
    openGlobalFavorites,
    openSettings,
    openSettingsSection,
    openWorkspaceSection,
    resetMockServers,
    saveSettings,
    setSwitch,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import { letTimePass, watchPaintedText } from './painted-text.helpers';
import { fetchXtreamEpgFixture } from './portal-mock-fixtures';

// ---------------------------------------------------------------------------
// C88 A (Hugo, 19 Nov 2026 at 19:12, « C88 A »): Direct's tiles show the
// programme on air and its bar under the name — the old app's `TuileChaine`
// with `NowNext` in `avancement` mode (`notes/ecrans-ancien/direct.md` § 2) —
// in « Tout » and in a category, asked through the channel list's guide queue
// for the tiles on screen; nothing once the guide is off in the settings.
// The same tile in the Favourites says it too, from its first picture once
// the page was seen (5-FAVORIS-DIRECT-EN-COURS-DES-LA-1RE-IMAGE-F4). So does
// Direct's own, opened again when its guide is too old to be asked for no more
// (5-DIRECT-REVENU-EMISSIONS-DES-LA-1RE-IMAGE-F4).
// ---------------------------------------------------------------------------

const credentials = { username: 'epg', password: 'epg' };

const DIRECT_TILES =
    'app-grid-list.live-all-items-grid mat-card.grid-card--tile';
const FAVORITE_TILES =
    'app-unified-favorites-families mat-card.grid-card--tile';

/**
 * The category survives a visit elsewhere (`xtream-epg.e2e.ts`); a click on
 * it again would clear it.
 */
async function keepCategory(page: Page, name: string): Promise<void> {
    const selected = page.locator(
        'app-workspace-context-panel .category-item[aria-current="true"]'
    );
    await expect(
        page
            .locator('app-workspace-context-panel .category-item:visible')
            .first()
    ).toBeVisible({ timeout: 20_000 });
    if (
        (await selected.count()) === 0 ||
        !(await selected.first().textContent())?.includes(name)
    ) {
        await clickCategoryByNameExact(page, name);
    }
}

test.describe("Aurora: the programme on air under Direct's tiles", () => {
    test('in « Tout », in a category and in the Favourites, and nothing with the guide off', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(180_000);
        await resetMockServers(request, ['xtream']);
        const fixture = await fetchXtreamEpgFixture(request, credentials);
        const current = fixture.shortEpg[0];
        const name = fixture.stream.name ?? '';
        expect(current?.title).toBeTruthy();
        expect(name).not.toBe('');
        const app = await launchElectronApp(dataDir, { env: { TZ: 'UTC' } });
        try {
            const page = app.mainWindow;
            await page.setViewportSize({ width: 1600, height: 900 });
            await addXtreamPortal(page, {
                name: 'Guide des tuiles',
                ...credentials,
            });
            await waitForXtreamWorkspaceReady(page);
            await openWorkspaceSection(page, 'Live TV');
            await expect(page).toHaveURL(/\/live(\?|$)/);

            const tiles = page.locator(DIRECT_TILES);
            const tileOf = (title: string) =>
                tiles.and(page.getByTitle(title, { exact: true })).first();
            const tile = tileOf(name);
            const barWidth = () =>
                tile
                    .locator('.channel-tile-bar-fill')
                    .evaluate((fill) =>
                        Number.parseFloat((fill as HTMLElement).style.width)
                    );

            // « Tout »: the field brings the channel's tile on screen.
            await expect(tiles.first()).toBeVisible({ timeout: 30_000 });
            const field = page
                .locator('app-live-showcase-toolbar')
                .locator('[data-test-id="catalog-list-search"]');
            await field.fill(name);
            await expect(tile).toBeVisible({ timeout: 20_000 });
            await expect(tile.locator('.channel-tile-now-title')).toHaveText(
                current.title,
                { timeout: 20_000 }
            );
            await expect.poll(barWidth).toBeGreaterThan(0);
            await field.clear();
            // The tiles are asked for one after the other: this one told, two
            // turns later at least, « Archive Cinema » has its answer too.
            await expect(
                tileOf('Overflow Live 2').locator('.channel-tile-now-title')
            ).toHaveText(/\S/, { timeout: 20_000 });

            // A category: its tiles, each with what the guide has for it.
            await clickCategoryByNameExact(page, fixture.categoryName);
            await expect(tile).toBeVisible({ timeout: 20_000 });
            await expect(tile.locator('.channel-tile-now-title')).toHaveText(
                current.title,
                { timeout: 20_000 }
            );
            await expect.poll(barWidth).toBeGreaterThan(0);
            expect(await barWidth()).toBeLessThan(100);
            // Its name says what it shows, in its order — the number, then
            // the name — (axe « label-content-name-mismatch », 20 Nov 2026),
            // then the programme.
            const written = await tile
                .locator('.channel-tile-name')
                .evaluate((element) =>
                    (element.textContent ?? '').replace(/\s+/g, ' ').trim()
                );
            expect(written.endsWith(name)).toBe(true);
            await expect(tile).toHaveAttribute(
                'aria-label',
                `${written}, ${current.title}`
            );
            // A channel the guide has nothing for: its name alone, no bar.
            const quiet = tileOf('Night Sports');
            await expect(quiet).toBeVisible();
            await expect(quiet.locator('.channel-tile-now-title')).toHaveCount(
                0
            );
            await expect(quiet.locator('.channel-tile-bar')).toHaveCount(0);
            await page.screenshot({
                path: test.info().outputPath('direct-tuiles-emission.png'),
            });
            // DEFAUT-LIGNE-EMISSION-D-UN-AUTRE-JOUR (25 Dec 2026): a guide
            // that stopped days ago has nothing for its channel either — its
            // last programme stayed there, days after its end.
            const stopped = tileOf('Archive Cinema');
            await expect(stopped).toBeVisible();
            await expect(
                stopped.locator('.channel-tile-now-title')
            ).toHaveCount(0);
            await expect(stopped.locator('.channel-tile-bar')).toHaveCount(0);

            // The Favourites, opened twice: the second time, the tile
            // says it from its first picture. It came empty, then filled.
            await tile.hover();
            const star = tile.getByTestId('grid-card-fav');
            await star.click();
            await expect(star).toHaveAttribute('aria-pressed', 'true');
            const favorite = page
                .locator(FAVORITE_TILES)
                .and(page.getByTitle(name, { exact: true }));
            await openGlobalFavorites(page);
            await expect(
                favorite.locator('.channel-tile-now-title')
            ).toHaveText(current.title, { timeout: 20_000 });

            // Direct again, more than five minutes later (a film, here the
            // Favourites): its tile says it from its first picture too, and
            // came empty, then filled, just the same.
            await letTimePass(page, 6 * 60_000);
            await expect(tiles).toHaveCount(0);
            const direct = await watchPaintedText(page, {
                items: DIRECT_TILES,
                named: name,
                text: '.channel-tile-now-title',
            });
            await openWorkspaceSection(page, 'Live TV');
            await keepCategory(page, fixture.categoryName);
            await expect(tile).toBeVisible({ timeout: 20_000 });
            await page.screenshot({
                path: test.info().outputPath('direct-revenu.png'),
            });
            await expect.poll(direct).toEqual([current.title]);

            await expect(favorite).toHaveCount(0);
            const shown = await watchPaintedText(page, {
                items: FAVORITE_TILES,
                named: name,
                text: '.channel-tile-now-title',
            });
            await openGlobalFavorites(page);
            await expect(favorite).toBeVisible({ timeout: 20_000 });
            await page.screenshot({
                path: test.info().outputPath('favoris-tuile-emission.png'),
            });
            await expect.poll(shown).toEqual([current.title]);

            // The guide turned off: no programme on any tile.
            await openSettings(page);
            await openSettingsSection(page, 'epg');
            await setSwitch(
                page.getByTestId('toggle-epg-enabled').getByRole('switch'),
                false
            );
            await saveSettings(page);
            await openWorkspaceSection(page, 'Live TV');
            await keepCategory(page, fixture.categoryName);
            await expect(tile).toBeVisible({ timeout: 20_000 });
            await expect(tiles.locator('.channel-tile-now-title')).toHaveCount(
                0
            );
            await expect(tile).toHaveAttribute('aria-label', written);
        } finally {
            await closeElectronApp(app);
        }
    });
});
