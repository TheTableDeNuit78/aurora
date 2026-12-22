import type { Locator } from '@playwright/test';
import {
    addXtreamPortal,
    channelItemByTitle,
    clickCategoryByNameExact,
    closeElectronApp,
    expect,
    launchElectronApp,
    openWorkspaceSection,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import {
    fetchXtreamEpgFixture,
    fetchXtreamLiveFixture,
} from './portal-mock-fixtures';

// ---------------------------------------------------------------------------
// C65 A (3) (Hugo, 18 Nov 2026 at 12:55): the TV guide's scope, « Only with
// EPG » and density move behind the maquette's round button
// (`notes/maquettes-validees/guide-tv.html:69-71`, `:275`), « Affichage »,
// so its bar holds on one 52px line: « Guide TV », the day, the spans, the
// field, « Revenir à maintenant », then the round button 8px after it and
// 12px from the bar's edge.
// ---------------------------------------------------------------------------

const credentials = { username: 'epg', password: 'epg' };

/**
 * `.btn-rond.r36` and its chevron, measured in the maquette at 19:10
 * (`notes/fenetre-5-c65/maquette-affichage.json`).
 */
const MAQUETTE_ROUND = {
    width: 36,
    height: 36,
    borderRadius: '50%',
    border: '1px solid rgb(58, 58, 71)',
    background: [14, 14, 18, 0.5],
    color: 'rgb(238, 238, 242)',
    icon: { width: 16, height: 16 },
    gapAfterNow: 8,
    fromBarEdge: 12,
};

function barLook(bar: Locator) {
    return bar.evaluate((element) => {
        const round = element.querySelector(
            '.guide-toolbar__display'
        ) as HTMLElement;
        const now = element.querySelector('.guide-toolbar__now') as HTMLElement;
        const icon = round.querySelector('mat-icon') as HTMLElement;
        const style = getComputedStyle(round);
        const own = round.getBoundingClientRect();
        const box = element.getBoundingClientRect();
        // `rgba(r, g, b, a)`, or `color(srgb r g b / a)` for a color-mix.
        const parts = (style.backgroundColor.match(/[\d.]+/g) ?? []).map(
            Number
        );
        const background = style.backgroundColor.startsWith('color(')
            ? [
                  ...parts.slice(0, 3).map((part) => Math.round(part * 255)),
                  parts[3] ?? 1,
              ]
            : [parts[0], parts[1], parts[2], parts[3] ?? 1];
        const shown = Array.from(element.children).filter(
            (child) => (child as HTMLElement).offsetParent !== null
        );
        const middles = shown
            .filter((child) => getComputedStyle(child).position !== 'absolute')
            .map((child) => {
                const rect = child.getBoundingClientRect();
                return rect.top + rect.height / 2 - box.top;
            });
        // One line: every control centred on the same middle (within 4px,
        // well under the 8px between two wrapped lines).
        const lines = middles.filter(
            (middle, index) =>
                middles.findIndex((other) => Math.abs(other - middle) <= 4) ===
                index
        ).length;
        return {
            bar: { height: box.height, lines },
            round: {
                width: own.width,
                height: own.height,
                borderRadius: style.borderRadius,
                border: `${style.borderTopWidth} ${style.borderTopStyle} ${style.borderTopColor}`,
                background,
                color: style.color,
                icon: {
                    width: icon.getBoundingClientRect().width,
                    height: icon.getBoundingClientRect().height,
                },
                gapAfterNow:
                    Math.round(
                        (own.left - now.getBoundingClientRect().right) * 100
                    ) / 100,
                fromBarEdge: Math.round((box.right - own.right) * 100) / 100,
            },
        };
    });
}

test.describe('Aurora: the TV guide keeps its filters behind « Affichage » (C65 A (3))', () => {
    test('draws the bar on one line with the maquette round button, whose menu holds the scope, « Only with EPG » and the density', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(180_000);
        await resetMockServers(request, ['xtream']);
        const fixture = await fetchXtreamEpgFixture(request, credentials);
        const live = await fetchXtreamLiveFixture(request, credentials);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        const guide = page.locator('app-epg-guide');
        const bar = guide.locator('.guide-toolbar');
        const display = guide.getByRole('button', {
            name: 'Display',
            exact: true,
        });
        const items = page.locator(
            '.guide-toolbar__display-menu [mat-menu-item]'
        );
        const scope = page.getByRole('menuitem', { name: /^Channels shown: / });
        const onlyWithEpg = page.getByRole('menuitemcheckbox', {
            name: 'Only with EPG',
        });
        const compact = page.getByRole('menuitemcheckbox', {
            name: 'Compact rows',
        });
        const firstRow = guide.getByRole('button', {
            name: live.items[0].name,
            exact: true,
        });
        const rowHeight = () =>
            guide
                .locator('app-epg-guide-row')
                .first()
                .evaluate((row) => row.getBoundingClientRect().height);
        try {
            await page.setViewportSize({ width: 1600, height: 1000 });
            await addXtreamPortal(page, {
                name: 'Synthetic Guide Portal',
                ...credentials,
            });
            await waitForXtreamWorkspaceReady(page);
            await openWorkspaceSection(page, 'Live TV');
            await clickCategoryByNameExact(page, fixture.categoryName);
            await channelItemByTitle(page, live.items[0].name ?? '')
                .first()
                .click();
            await page.getByTestId('xtream-epg-guide').click();
            await expect(firstRow).toBeVisible();

            // The bar: no filter group left in it, one 52px line, the round
            // button drawn as the maquette's.
            await expect(bar.locator('.guide-toolbar__filters')).toHaveCount(0);
            await expect(bar.locator('.guide-toolbar__toggle')).toHaveCount(0);
            const wide = await barLook(bar);
            expect(wide.bar).toEqual({ height: 52, lines: 1 });
            expect(wide.round).toEqual(MAQUETTE_ROUND);
            await page.mouse.move(8, 990);
            await bar.screenshot({
                path: test.info().outputPath('guide-barre-affichage.png'),
            });

            // The maquette's own window: still one line.
            await page.setViewportSize({ width: 1280, height: 900 });
            await expect
                .poll(async () => (await barLook(bar)).bar)
                .toEqual({
                    height: 52,
                    lines: 1,
                });
            await page.screenshot({
                path: test.info().outputPath('guide-1280-affichage.png'),
            });

            // « Affichage »: the scope, then the two switches.
            await display.click();
            await expect(items).toHaveCount(3);
            expect(
                await items.evaluateAll((rows) =>
                    rows.map((row) => row.getAttribute('role'))
                )
            ).toEqual(['menuitem', 'menuitemcheckbox', 'menuitemcheckbox']);
            await expect(onlyWithEpg).toBeEnabled({ timeout: 20_000 });
            await expect(onlyWithEpg).toHaveAttribute('aria-checked', 'false');
            await expect(compact).toHaveAttribute('aria-checked', 'false');
            // Once Material's opening fade is over: a capture taken during it
            // showed the guide through the menu (20:56, 19 Nov).
            await expect(
                page.locator('.guide-toolbar__display-menu')
            ).toHaveCSS('opacity', '1');
            // Both switches' tracks end on the row's edge (seen in the app on
            // 20 Nov 2026 at 01:15: « Compact rows », one line long, had its
            // track against its name, 157px left of « Only with EPG »'s).
            const trackEnd = async (row: typeof compact) => {
                const box = await row
                    .locator('.guide-toolbar__switch')
                    .boundingBox();
                return Math.round((box?.x ?? 0) + (box?.width ?? 0));
            };
            expect(await trackEnd(compact)).toBe(await trackEnd(onlyWithEpg));
            await page.screenshot({
                path: test.info().outputPath('guide-menu-affichage.png'),
            });

            // The density switches the rows and leaves the menu open.
            const comfortable = await rowHeight();
            await compact.click();
            await expect(compact).toHaveAttribute('aria-checked', 'true');
            await expect.poll(rowHeight).toBeLessThan(comfortable);
            await expect(items).toHaveCount(3);
            await compact.click();
            await expect(compact).toHaveAttribute('aria-checked', 'false');
            await expect.poll(rowHeight).toBe(comfortable);

            // The scope opens its own list beside it; a pick closes both
            // and the row then names the new scope.
            await scope.click();
            const group = page.getByRole('menuitemradio', {
                name: fixture.categoryName,
                exact: true,
            });
            await group.click();
            await expect(items).toHaveCount(0);
            await display.click();
            await expect(scope).toHaveAttribute(
                'aria-label',
                `Channels shown: ${fixture.categoryName}`
            );
            await scope.click();
            await expect(group).toHaveAttribute('aria-checked', 'true');
            await page
                .getByRole('menuitemradio', {
                    name: 'All channels',
                    exact: true,
                })
                .click();
            await display.click();
            await expect(scope).toHaveAttribute(
                'aria-label',
                'Channels shown: All channels'
            );

            // Escape closes the menu and leaves the guide open.
            await page.keyboard.press('Escape');
            await expect(items).toHaveCount(0);
            await expect(guide).toBeVisible();
            await expect(display).toBeFocused();

            // TESTS.md, Guide TV, « Échap deux fois » (seen in the app on
            // 20 Nov 2026 at 01:05): the pointer still resting on « Affichage »,
            // its tooltip came back as the menu went and took this Escape.
            await page.keyboard.press('Escape');
            await expect(guide).toHaveCount(0);
        } finally {
            await closeElectronApp(app);
        }
    });
});
