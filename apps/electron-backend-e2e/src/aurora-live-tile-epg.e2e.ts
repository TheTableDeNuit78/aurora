import {
    addXtreamPortal,
    clickCategoryByNameExact,
    closeElectronApp,
    expect,
    launchElectronApp,
    openSettings,
    openSettingsSection,
    openWorkspaceSection,
    resetMockServers,
    saveSettings,
    setSwitch,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import { fetchXtreamEpgFixture } from './portal-mock-fixtures';

// ---------------------------------------------------------------------------
// C88 A (Hugo, 19 Nov 2026 at 19:12, « C88 A »): Direct's tiles show the
// programme on air and its bar under the name — the old app's `TuileChaine`
// with `NowNext` in `avancement` mode (`notes/ecrans-ancien/direct.md` § 2) —
// in « Tout » and in a category, asked through the channel list's guide queue
// for the tiles on screen; nothing once the guide is off in the settings.
// ---------------------------------------------------------------------------

const credentials = { username: 'epg', password: 'epg' };

test.describe("Aurora: the programme on air under Direct's tiles", () => {
    test('in « Tout » and in a category, and nothing with the guide off', async ({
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

            const tiles = page.locator(
                'app-grid-list.live-all-items-grid mat-card.grid-card--tile'
            );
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

            // The guide turned off: no programme on any tile.
            await openSettings(page);
            await openSettingsSection(page, 'epg');
            await setSwitch(
                page.getByTestId('toggle-epg-enabled').getByRole('switch'),
                false
            );
            await saveSettings(page);
            await openWorkspaceSection(page, 'Live TV');
            // The category survives the settings visit (`xtream-epg.e2e.ts`);
            // a click on it again would clear it.
            const selected = page.locator(
                'app-workspace-context-panel .category-item[aria-current="true"]'
            );
            await expect(
                page
                    .locator(
                        'app-workspace-context-panel .category-item:visible'
                    )
                    .first()
            ).toBeVisible({ timeout: 20_000 });
            if (!(
                (await selected.count()) > 0 &&
                (await selected.first().textContent())?.includes(
                    fixture.categoryName
                )
            )) {
                await clickCategoryByNameExact(page, fixture.categoryName);
            }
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
