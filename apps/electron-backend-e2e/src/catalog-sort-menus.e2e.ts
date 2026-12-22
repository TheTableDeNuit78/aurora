import type { Locator, Page } from '@playwright/test';
import {
    addXtreamPortal,
    clickCategoryByNameExact,
    closeElectronApp,
    createMutableTextServer,
    defaultXtreamPassword,
    defaultXtreamUsername,
    expect,
    importM3uPlaylistFromUrl,
    launchElectronApp,
    openSources,
    openWorkspaceSection,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import { fetchXtreamLiveFixture } from './portal-mock-fixtures';
import { openM3uPlaylists } from './support/open-active-account';
import { applyTheme, expectTextContrast } from './theme-contrast';

// ---------------------------------------------------------------------------
// The catalog header's sort list, whole at 1280px in en and fr: in the web
// app now (`apps/web-e2e/src/catalog-header-lists.e2e.ts`), where IPTVnator's
// header lives on — here Films and Series open on the old Aurora's showcase
// and toolbar (T7a, T7b).
//
// Single-choice menus (live channels, categories, sources) are radio
// groups: every row reserves the same leading check slot, so the labels share
// one left edge, and `aria-checked` marks the active choice.
//
// « Refine », its rating and watch submenus and its chips left (C170 a, Hugo,
// 28 Nov 2026 at 21:35 and 21:44): the sort and the watch status are the
// toolbar's two native lists, driven from the keyboard, and the lit watch
// list keeps its look whichever stylesheet the page added last.
// ---------------------------------------------------------------------------

function openMenuPanel(page: Page): Locator {
    return page.locator('.cdk-overlay-pane .mat-mdc-menu-panel').last();
}

async function settleAnimations(menu: Locator): Promise<void> {
    await menu.evaluate((element) =>
        Promise.all(
            element
                .getAnimations()
                .map((animation) => animation.finished.catch(() => undefined))
        )
    );
}

async function closeMenu(page: Page, menu: Locator): Promise<void> {
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
}

interface RadioRow {
    checked: string | null;
    labelLeft: number;
    checkVisible: boolean;
}

async function radioRows(group: Locator): Promise<RadioRow[]> {
    return group.getByRole('menuitemradio').evaluateAll((rows) =>
        rows.map((row) => {
            const check = row.querySelector('.app-menu-item-radio-check');
            return {
                checked: row.getAttribute('aria-checked'),
                labelLeft: Math.round(
                    row
                        .querySelector('.mat-mdc-menu-item-text')
                        ?.getBoundingClientRect().left ?? Number.NaN
                ),
                checkVisible:
                    check !== null &&
                    getComputedStyle(check).visibility === 'visible',
            };
        })
    );
}

/**
 * One radio group: every label on one left edge, exactly the expected row
 * checked, and the check glyph visible on that row only.
 */
async function expectRadioGroup(
    group: Locator,
    checkedIndex: number,
    label: string
): Promise<void> {
    const rows = await radioRows(group);
    expect(rows.length, label).toBeGreaterThan(1);
    expect(
        [...new Set(rows.map((row) => row.labelLeft))],
        `${label}: label offsets ${JSON.stringify(rows)}`
    ).toHaveLength(1);
    expect(
        rows.map((row) => row.checked),
        label
    ).toEqual(rows.map((_, index) => String(index === checkedIndex)));
    expect(
        rows.map((row) => row.checkVisible),
        label
    ).toEqual(rows.map((_, index) => index === checkedIndex));
}

test.describe('Electron catalog sort menus', () => {
    test('drives the watch status from the keyboard in a 600px-tall window, right after the sort list', async ({
        dataDir,
        request,
    }) => {
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;

        try {
            await addXtreamPortal(page);
            await waitForXtreamWorkspaceReady(page);
            await page.setViewportSize({ width: 1280, height: 600 });
            await openWorkspaceSection(page, 'Movies');
            await expect(
                page.locator('app-category-content-view mat-card').first()
            ).toBeVisible({ timeout: 20_000 });
            await expect(page.locator('.refine-action')).toHaveCount(0);

            const sort = page.getByTestId('catalog-sort-select');
            const watch = page.getByTestId('catalog-watch-select');
            // Keyboard only: park the pointer away from the toolbar.
            await page.mouse.move(0, 0);
            await sort.focus();
            await page.keyboard.press('Tab');
            await expect(watch).toBeFocused();
            // A closed list steps through its choices: « Unwatched » lights
            // it, « All movies » puts it out.
            await page.keyboard.press('ArrowDown');
            await expect(watch).toHaveValue('unwatched');
            await expect(watch).toHaveClass(/is-on/);
            await page.keyboard.press('ArrowUp');
            await expect(watch).toHaveValue('');
            await expect(watch).not.toHaveClass(/is-on/);
            // The sort is untouched.
            await expect(sort).toHaveValue('date-desc');
        } finally {
            await closeElectronApp(app);
        }
    });

    test("keeps the lit watch list's look whichever stylesheet the page added last", async ({
        dataDir,
        request,
    }) => {
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;

        try {
            await addXtreamPortal(page);
            await waitForXtreamWorkspaceReady(page);
            await page.setViewportSize({ width: 1280, height: 800 });
            await openWorkspaceSection(page, 'Movies');
            await expect(
                page.locator('app-category-content-view mat-card').first()
            ).toBeVisible({ timeout: 20_000 });
            const sort = page.getByTestId('catalog-sort-select');
            const watch = page.getByTestId('catalog-watch-select');
            await watch.selectOption('unwatched');
            await expect(watch).toHaveClass(/is-on/);

            const shape = (list: Locator) =>
                list.evaluate((element) => {
                    const style = getComputedStyle(element);
                    return {
                        height: Math.round(
                            element.getBoundingClientRect().height
                        ),
                        radius: style.borderRadius,
                    };
                });
            const look = async () => ({
                shape: await shape(watch),
                lit: await watch.evaluate((element) => {
                    const style = getComputedStyle(element);
                    return {
                        gradient: style.backgroundImage.includes('gradient'),
                        border: style.borderTopColor,
                        color: style.color,
                    };
                }),
            });

            const initial = await look();
            // The sort list's shape, lit by the toolbar's gradient.
            expect(initial.shape).toEqual(await shape(sort));
            expect(initial.lit.gradient).toBe(true);

            // Angular removes a component's stylesheet with its last instance
            // and appends it again with the next one, so any sheet may come
            // last: each one, moved last in turn, leaves the lit list as it
            // was. (Material's button sheet came with « Refine », the page's
            // only Material button; the native list owes it nothing.)
            const moved = await watch.evaluate((element) => {
                const read = () => {
                    const style = getComputedStyle(element);
                    return JSON.stringify({
                        height: Math.round(
                            element.getBoundingClientRect().height
                        ),
                        radius: style.borderRadius,
                        gradient: style.backgroundImage.includes('gradient'),
                        border: style.borderTopColor,
                        color: style.color,
                    });
                };
                const before = read();
                const sheets = [...document.head.querySelectorAll('style')];
                const drifts: string[] = [];
                for (const sheet of sheets) {
                    document.head.append(sheet);
                    const now = read();
                    if (now !== before)
                        drifts.push(
                            `${(sheet.textContent ?? '').slice(0, 80)} → ${now}`
                        );
                }
                return {
                    sheets: sheets.length,
                    own: sheets.filter((sheet) =>
                        sheet.textContent?.includes('catalog-toolbar__watch')
                    ).length,
                    drifts,
                };
            });
            expect(moved.own, 'the catalog view sheet').toBeGreaterThanOrEqual(
                1
            );
            expect(moved.sheets).toBeGreaterThan(moved.own);
            expect(moved.drifts, 'a sheet moved last').toEqual([]);
            expect(await look(), 'every sheet moved last').toEqual(initial);
        } finally {
            await closeElectronApp(app);
        }
    });

    test('shows aligned radio rows with a legible check in the live, category and source sort menus, in light and dark themes', async ({
        dataDir,
        request,
    }) => {
        await resetMockServers(request, ['xtream']);
        const liveFixture = await fetchXtreamLiveFixture(request, {
            username: defaultXtreamUsername,
            password: defaultXtreamPassword,
        });
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        const servers: { close(): Promise<void> }[] = [];

        try {
            await addXtreamPortal(page);
            await waitForXtreamWorkspaceReady(page);
            await openWorkspaceSection(page, 'Live TV');
            await clickCategoryByNameExact(page, liveFixture.categoryName);
            // A category keeps Direct's tiles, sorted by the toolbar's own
            // list, until a channel plays (C63 A, Hugo, 18 Nov 2026 at
            // 12:55); the channel list, with its sort menu, comes with it.
            const tile = page
                .locator('app-live-stream-layout mat-card.grid-card--tile')
                .first();
            await expect(tile).toBeVisible({ timeout: 20_000 });
            await tile.click();
            await expect(
                page
                    .locator('app-live-stream-layout .sidebar')
                    .getByTestId('channel-item')
                    .first()
            ).toBeVisible({ timeout: 20_000 });

            for (const theme of ['light', 'dark'] as const) {
                await applyTheme(page, theme);

                await page
                    .getByRole('button', { name: 'Sort channels', exact: true })
                    .click();
                let menu = openMenuPanel(page);
                await expect(menu).toBeVisible();
                await settleAnimations(menu);
                await expectRadioGroup(menu, 0, `${theme} live channels`);
                await expectCheckedRowLegible(menu);
                await menu
                    .getByRole('menuitemradio', { name: 'Name Z-A' })
                    .click();
                await expect(menu).toBeHidden();
                await page
                    .getByRole('button', { name: 'Sort channels', exact: true })
                    .click();
                menu = openMenuPanel(page);
                await settleAnimations(menu);
                await expectRadioGroup(menu, 2, `${theme} live channels`);
                await menu
                    .getByRole('menuitemradio', { name: 'Server order' })
                    .click();
                await expect(menu).toBeHidden();

                await page
                    .getByRole('button', {
                        name: 'Sort categories',
                        exact: true,
                    })
                    .click();
                menu = openMenuPanel(page);
                await expect(menu).toBeVisible();
                await settleAnimations(menu);
                await expectRadioGroup(menu, 0, `${theme} categories`);
                await expectCheckedRowLegible(menu);
                await closeMenu(page, menu);
            }

            // The sources' sort lives on « Playlists M3U » (S2-6, C167 b:
            // « Comptes » with an account is the mock-up's poster alone), so
            // an M3U list comes to be sorted.
            const m3u = await createMutableTextServer(
                '#EXTM3U\n#EXTINF:-1,Sort Menu Channel\nhttps://streams.example.test/sort-menu.m3u8\n',
                {
                    contentType: 'audio/x-mpegurl',
                    resourcePath: '/sort-menu.m3u',
                }
            );
            servers.push(m3u);
            await importM3uPlaylistFromUrl(page, m3u.resourceUrl);
            await openSources(page);
            await expect(page.getByTestId('account-poster')).toBeVisible();
            await expect(
                page.locator('app-workspace-sources .sort-trigger')
            ).toHaveCount(0);
            await openM3uPlaylists(page);
            for (const theme of ['light', 'dark'] as const) {
                await applyTheme(page, theme);
                await page
                    .locator('app-workspace-sources .sort-trigger')
                    .click();
                const menu = openMenuPanel(page);
                await expect(menu).toBeVisible();
                await settleAnimations(menu);
                await expectRadioGroup(menu, 0, `${theme} sources`);
                await expectCheckedRowLegible(menu);
                await closeMenu(page, menu);
            }
        } finally {
            await closeElectronApp(app);
            for (const server of servers) {
                await server.close();
            }
        }
    });
});

/** The check glyph is a graphic (3:1); the label is text (4.5:1). */
async function expectCheckedRowLegible(menu: Locator): Promise<void> {
    const row = menu.locator('[role="menuitemradio"][aria-checked="true"]');
    await expectTextContrast(row.locator('.app-menu-item-radio-check'), 3);
    await expectTextContrast(row.locator('.mat-mdc-menu-item-text'), 4.5);
}
