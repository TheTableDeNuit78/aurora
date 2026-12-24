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

/** What a tile says is on, each time it changes, from its first picture. */
async function watchTile(
    page: Page,
    tiles: string,
    title: string
): Promise<() => Promise<string[]>> {
    await page.evaluate(
        ([selector, wanted]) => {
            const seen: string[] = [];
            new MutationObserver(() => {
                const tile = Array.from(
                    document.querySelectorAll(selector)
                ).find((each) => each.getAttribute('title') === wanted);
                if (!tile) return;
                const shown =
                    tile
                        .querySelector('.channel-tile-now-title')
                        ?.textContent?.trim() ?? '';
                if (seen[seen.length - 1] !== shown) seen.push(shown);
            }).observe(document.body, {
                characterData: true,
                childList: true,
                subtree: true,
            });
            Object.assign(window, { [selector]: seen });
        },
        [tiles, title]
    );
    return () =>
        page.evaluate(
            (selector) =>
                (window as unknown as Record<string, string[]>)[selector],
            tiles
        );
}

async function diag(page: Page, tiles: string, title: string): Promise<() => Promise<string>> {
    await page.evaluate(
        ([selector, wanted]) => {
            const log: string[] = [];
            const start = performance.now();
            let dom = '-';
            let painted = '-';
            let frames = 0;
            const read = (): string => {
                const all = document.querySelectorAll(selector);
                const tile = Array.from(all).find(
                    (each) => each.getAttribute('title') === wanted
                );
                const current = document
                    .querySelector(
                        'app-workspace-context-panel .category-item[aria-current="true"]'
                    )
                    ?.textContent?.trim()
                    .slice(0, 12);
                const text = tile
                    ?.querySelector('.channel-tile-now-title')
                    ?.textContent?.trim();
                const box = tile?.getBoundingClientRect();
                return `${tile ? (text ?? 'VIDE') : 'pas de tuile'}/${all.length}/${current ?? 'Tout'}/y${box ? Math.round(box.top) : ''}`;
            };
            const note = (what: string, value: string) =>
                log.push(
                    `${what} ${Math.round(performance.now() - start)}ms i${frames} ${value}`
                );
            new MutationObserver(() => {
                const now = read();
                if (now !== dom) note('dom', (dom = now));
            }).observe(document.body, {
                attributes: true,
                characterData: true,
                childList: true,
                subtree: true,
            });
            const each = () => {
                const channel = new MessageChannel();
                channel.port1.onmessage = () => {
                    frames++;
                    const now = read();
                    if (now !== painted) note('peint', (painted = now));
                };
                channel.port2.postMessage(0);
                requestAnimationFrame(each);
            };
            requestAnimationFrame(each);
            Object.assign(window, { diagLog: log });
        },
        [tiles, title]
    );
    return () =>
        page.evaluate(() =>
            (window as unknown as { diagLog: string[] }).diagLog.join(' ; ')
        );
}

/** The page's clock, that much later: no answer of its guide is good any more. */
async function letTimePass(page: Page, ms: number): Promise<void> {
    await page.evaluate((later) => {
        const now = Date.now.bind(Date);
        Date.now = () => now() + later;
    }, ms);
}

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
            const first = await diag(page, DIRECT_TILES, name);
            await openWorkspaceSection(page, 'Live TV');
            await expect(tile).toBeVisible({ timeout: 20_000 });
            await page.waitForTimeout(1500);
            const good = await first();
            await openGlobalFavorites(page);
            await expect(tiles).toHaveCount(0);
            await letTimePass(page, 6 * 60_000);
            const second = await diag(page, DIRECT_TILES, name);
            await openWorkspaceSection(page, 'Live TV');
            await expect(tile).toBeVisible({ timeout: 20_000 });
            await page.waitForTimeout(1500);
            const old = await second();
            throw new Error(`SANS ATTENDRE ${good} ||| SIX MINUTES ${old}`);
            await expect(tiles).toHaveCount(0);
            const direct = await watchTile(page, DIRECT_TILES, name);
            await openWorkspaceSection(page, 'Live TV');
            await keepCategory(page, fixture.categoryName);
            await expect(tile).toBeVisible({ timeout: 20_000 });
            await page.screenshot({
                path: test.info().outputPath('direct-revenu.png'),
            });
            expect(await direct()).toEqual([current.title]);

            await expect(favorite).toHaveCount(0);
            const shown = await watchTile(page, FAVORITE_TILES, name);
            await openGlobalFavorites(page);
            await expect(favorite).toBeVisible({ timeout: 20_000 });
            await page.screenshot({
                path: test.info().outputPath('favoris-tuile-emission.png'),
            });
            expect(await shown()).toEqual([current.title]);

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
