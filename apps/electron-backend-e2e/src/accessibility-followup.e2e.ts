import { writeFileSync } from 'node:fs';
import {
    addStalkerPortal,
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    openGlobalFavorites,
    openSettings,
    openSettingsSection,
    switchUnifiedCollectionContent,
    test,
    waitForM3uCatalog,
    waitForXtreamWorkspaceReady,
    writeTemporaryM3uFile,
    m3uChannels,
    CHANNEL_STAR,
} from './electron-test-fixtures';
import { startAccessibilityFixture } from './accessibility-followup.fixture';
import { expectTextContrast } from './theme-contrast';
import { choosePlayer } from './xtream-live-format.fixture';

let fixture: Awaited<ReturnType<typeof startAccessibilityFixture>>;
test.beforeAll(async () => {
    fixture = await startAccessibilityFixture();
});
test.afterAll(async () => {
    await fixture.close();
});

// Aurora is the app's only theme (C99 A, Hugo, 20 Nov 2026 at 20:49): the
// contrast is checked on it, where IPTVnator checked each of its presets.
test('@electron @a11y Settings text meets contrast in Aurora, the only theme', async ({
    dataDir,
}) => {
    const app = await launchElectronApp(dataDir);
    const page = app.mainWindow;
    try {
        await openSettings(page);
        await openSettingsSection(page, 'appearance');
        for (const theme of ['aurora'] as const) {
            await expect(page.locator('body')).toHaveAttribute(
                'data-app-theme',
                theme
            );
            await expect(page.getByTestId('select-theme')).toHaveCount(0);
            await expectTextContrast(
                page.locator('.settings-section-item.active .nav-item-label')
            );
            const coverOptions = page
                .getByTestId('select-cover-size')
                .locator('.theme-switcher__option');
            // The old four sizes, « Très petite » first (C61 2 B).
            await expect(coverOptions).toHaveCount(4);
            for (const option of await coverOptions.all()) {
                await expectTextContrast(option);
            }
        }
    } finally {
        await closeElectronApp(app);
    }
});

test('@electron @a11y compact player settings remain reachable at genuine 200% zoom', async ({
    dataDir,
}) => {
    const file = writeTemporaryM3uFile(dataDir, 'synthetic-a11y.m3u', [
        {
            name: 'Synthetic Clip',
            groupTitle: 'Synthetic Group',
            url: `${fixture.url}/clip.webm`,
        },
    ]);
    const app = await launchElectronApp(dataDir, { appArgs: [file] });
    const page = app.mainWindow;
    try {
        await waitForM3uCatalog(page);
        // HTML5 is the default (C316 b): saved only if it was not already.
        await choosePlayer(page);
        // Escape on a settings page is Back to their summary, then out.
        await page.keyboard.press('Escape');
        await page.waitForURL(/\/workspace\/settings\/overview$/);
        await page.keyboard.press('Escape');
        await page.waitForURL(
            (url) => !url.href.includes('/workspace/settings')
        );
        await m3uChannels(page).first().click();
        const video = page.locator('app-web-player-view video');
        await expect
            .poll(() =>
                video.evaluate((el: HTMLVideoElement) => el.duration > 5)
            )
            .toBe(true);
        await video.evaluate((el: HTMLVideoElement) => el.pause());
        for (const height of [800, 600]) {
            await app.electronApp.evaluate(({ BrowserWindow }, height) => {
                const win = BrowserWindow.getAllWindows()[0];
                win.setContentSize(1280, height);
            }, height);
            // Chromium zoom, not CDP page-scale emulation; reapply after each resize.
            await app.electronApp.evaluate(({ BrowserWindow }) => {
                BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(2);
            });
            await expect.poll(() => page.evaluate(() => innerWidth)).toBe(640);
            const opener = page.getByTestId('player-controls-settings-button');
            await opener.focus();
            await page.keyboard.press('Enter');
            const sheet = page.locator('app-player-settings-panel');
            await expect(sheet).toHaveClass(/player-settings--sheet/);
            await expect
                .poll(() =>
                    sheet
                        .locator('.player-settings__body')
                        .evaluate((el) => el.clientHeight)
                )
                .toBeGreaterThan(0);
            const speed = sheet.getByRole('radio', {
                name: '2×',
                exact: true,
            });
            await speed.focus();
            await expect(speed).toBeFocused();
            await expect
                .poll(() =>
                    speed.evaluate((el) => {
                        const box = el.getBoundingClientRect();
                        return el.contains(
                            document.elementFromPoint(
                                box.x + box.width / 2,
                                box.y + box.height / 2
                            )
                        );
                    })
                )
                .toBe(true);
            await expect(speed).toBeInViewport({ ratio: 1 });
            // capturePage includes the complete native window at Chromium zoom.
            const capture = await app.electronApp.evaluate(
                async ({ BrowserWindow }) =>
                    (
                        await BrowserWindow.getAllWindows()[0].webContents.capturePage()
                    )
                        .toPNG()
                        .toString('base64')
            );
            writeFileSync(
                test.info().outputPath(`player-200-${height}-aurora.png`),
                Buffer.from(capture, 'base64')
            );
            await page.keyboard.press('Space');
            await expect
                .poll(() =>
                    video.evaluate((el: HTMLVideoElement) => el.playbackRate)
                )
                .toBe(2);
            await page.keyboard.press('Escape');
            await expect(sheet).toHaveCount(0);
            await expect(opener).toBeFocused();
        }
    } finally {
        await closeElectronApp(app);
    }
});

test('@electron @a11y catalog search announces counts and deep detail returns focus; seasons use one Tab stop', async ({
    dataDir,
}) => {
    test.setTimeout(120_000);
    const app = await launchElectronApp(dataDir);
    const page = app.mainWindow;
    try {
        await addXtreamPortal(page, {
            serverUrl: fixture.url,
            name: 'Synthetic Accessibility Source',
            username: 'synthetic-a',
            password: 'synthetic-only',
        });
        await waitForXtreamWorkspaceReady(page);
        // The count's own live region: with no match, the empty list (and a
        // loading notice) are status regions too, and a locator that meets
        // two fails at once, never retried — red whenever both are drawn in
        // the same frame (the night passage of 21 Dec 2026, 11:21).
        const status = page.locator(
            'app-category-content-view .category-subtitle[role="status"]'
        );
        await expect(status).toContainText('320');
        await expect(status).toHaveAttribute('aria-atomic', 'true');
        // The list's own field (C61 1 B): on Films, the bar searches the
        // whole account.
        const search = page.locator(
            'app-category-content-view [data-test-id="catalog-list-search"]'
        );
        await search.fill('synthetic-no-match');
        // Both live regions drawn first, every time: the race that made
        // this red is now the case the test reads.
        await expect(
            page.locator(
                'app-category-content-view [data-test-id="catalog-empty"][role="status"]'
            )
        ).toBeVisible();
        await expect(status).toContainText('0');
        await expect(search).toBeFocused();
        await search.fill('');
        await expect(status).toContainText('320');
        const grid = page.locator('app-grid-list');
        await grid.evaluate((el) => {
            el.scrollTop = el.scrollHeight;
        });
        // Infinite append can change .last() between keyboard and attribute reads.
        const key = await grid
            .locator('mat-card')
            .last()
            .getAttribute('data-catalog-focus-key');
        const card = grid.locator(`[data-catalog-focus-key="${key}"]`);
        await card.focus();
        await expect
            .poll(() => grid.evaluate((el) => el.scrollTop))
            .toBeGreaterThan(0);
        /*
         * 3R-E2E-A11Y-RETOUR-FICHE-HAUTEUR-226-F2: the way back keeps the
         * title at the top of the grid (4-12, 16 Dec 2026), not the px from
         * the list's top — the rows above it, not drawn yet, are shorter: the
         * card at the very same place in the view (361 px), scrollTop 235 px
         * lower (8354 → 8119, traced, 21 Dec 2026). So the card is read in
         * the view: whole (the line under the bar and the sticky header to
         * the grid's bottom, `grid-top-title.ts`), and never more than a
         * third of its height lower than it was — a list sent back to its
         * top, then brought to the card, would leave it at the bottom edge.
         */
        const placeInView = (lift = false) =>
            card.evaluate((el, toLine) => {
                const host = el.closest('app-grid-list') as HTMLElement;
                const view = host.getBoundingClientRect();
                const line =
                    view.top +
                    host.clientTop +
                    (Number.parseFloat(
                        getComputedStyle(host).scrollPaddingTop
                    ) || 0) +
                    (Number.parseFloat(getComputedStyle(el).scrollMarginTop) ||
                        0);
                if (toLine) {
                    host.scrollTop += el.getBoundingClientRect().top - line;
                }
                const box = el.getBoundingClientRect();
                const bottom = view.top + host.clientTop + host.clientHeight;
                return {
                    top: box.top - line,
                    below: bottom - box.bottom,
                    height: box.height,
                    view: bottom - line,
                };
            }, lift);
        // A card taller than half the view (326 of 487 px, 21 Dec 2026)
        // sits whole only at the line or at the bottom edge — where a list
        // sent to its top would leave it too. So it is brought to the line,
        // the rows appended under it giving the room: the poll scrolls
        // again until the list has grown enough for it to hold.
        await expect
            .poll(async () => Math.abs((await placeInView(true)).top) <= 1)
            .toBe(true);
        const before = await placeInView();
        // Whole in the view, and the bottom edge more than a third of its
        // height lower.
        expect(before.top).toBeGreaterThanOrEqual(-1);
        expect(before.below).toBeGreaterThanOrEqual(-1);
        expect(before.top + before.height / 3).toBeLessThan(
            before.view - before.height
        );
        await page.keyboard.press('Enter');
        await expect(page.locator('app-portal-detail-shell h1')).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(
            grid.locator(`[data-catalog-focus-key="${key}"]`)
        ).toBeFocused();
        // Back by the keyboard, its focus ring shows: the grid brings it
        // whole into the view only then (by the mouse, further down: not).
        await expect
            .poll(() => card.evaluate((el) => el.matches(':focus-visible')))
            .toBe(true);
        // Its numbers come with a red: where the card was, where it is.
        await expect
            .poll(async () => {
                const after = await placeInView();
                return {
                    before,
                    after,
                    whole: after.top >= -1 && after.below >= -1,
                    notLower: after.top <= before.top + before.height / 3,
                };
            })
            .toMatchObject({ whole: true, notLower: true });
        await card.focus();
        await page.keyboard.press('Enter');
        await expect(page.locator('app-portal-detail-shell h1')).toBeVisible();
        await page.getByTestId('workspace-header-back').focus();
        await page.keyboard.press('Enter');
        await expect(card).toBeFocused();
        // There and back by the mouse: the focus comes back with no ring,
        // and the title at the top stays at its very place (4-12) — the
        // grid is not asked to bring the card whole (3R-E2E-A11Y-RETOUR-
        // FICHE-HAUTEUR-226-F2; the grid's side: its jest cases).
        await card.click();
        await expect(page.locator('app-portal-detail-shell h1')).toBeVisible();
        await page.getByTestId('workspace-header-back').click();
        await expect(card).toBeFocused();
        // read once: the ring is set as the focus lands (awaited above)
        expect(await card.evaluate((el) => el.matches(':focus-visible'))).toBe(
            false
        );
        await page.getByRole('link', { name: 'Series', exact: true }).click();
        await grid.locator('mat-card').first().click();
        const tabs = page.locator('app-season-tabs [role="tab"]');
        await expect(tabs).toHaveCount(3);
        await tabs.first().focus();
        await page.keyboard.press('End');
        await expect(tabs.last()).toBeFocused();
        await expect(tabs.last()).toHaveAttribute('aria-selected', 'true');
        await expect(
            page.locator('app-season-tabs [role="tab"][tabindex="0"]')
        ).toHaveCount(1);
        const panelId = await tabs.last().getAttribute('aria-controls');
        await expect(page.locator(`[id="${panelId}"]`)).toHaveAttribute(
            'role',
            'tabpanel'
        );
        await expect(page.locator(`[id="${panelId}"]`)).toHaveAttribute(
            'aria-labelledby',
            (await tabs.last().getAttribute('id')) as string
        );
        await page.screenshot({
            path: test.info().outputPath('synthetic-season-tabs.png'),
        });
        await page.keyboard.press('ArrowRight');
        await expect(tabs.first()).toBeFocused();
        await page.keyboard.press('Tab');
        await expect(tabs.first()).not.toBeFocused();
        await page.keyboard.press('Shift+Tab');
        await expect(tabs.first()).toBeFocused();
    } finally {
        await closeElectronApp(app);
    }
});

test('@electron @a11y removing focused favorite rows keeps focus in the list', async ({
    dataDir,
}) => {
    const file = writeTemporaryM3uFile(
        dataDir,
        'synthetic-favorites.m3u',
        [1, 2].map((id) => ({
            name: `Synthetic Channel ${id}`,
            groupTitle: 'Synthetic Group',
            url: `${fixture.url}/clip.webm?id=${id}`,
        }))
    );
    const app = await launchElectronApp(dataDir, { appArgs: [file] });
    const page = app.mainWindow;
    try {
        await waitForM3uCatalog(page);
        const stars = m3uChannels(page).locator(CHANNEL_STAR);
        await stars.nth(0).click();
        await stars.nth(1).click();
        await openGlobalFavorites(page);
        // The keyboard list lives on « Chaînes » (« Tout » shows tiles).
        await switchUnifiedCollectionContent(page, 'Live TV');
        const pane = page.locator(
            'app-global-favorites-list [appChannelScrollFocus]'
        );
        const rows = pane.locator('app-channel-list-item');
        await expect(rows).toHaveCount(2);
        await rows.first().locator('.favorite-button').focus();
        await page.keyboard.press('Space');
        await expect(rows).toHaveCount(1);
        await expect(
            rows.first().locator('button.channel-content')
        ).toBeFocused();
        await rows.first().locator('.favorite-button').focus();
        await page.keyboard.press('Space');
        await expect(rows).toHaveCount(0);
        await expect(page.locator('main')).toBeFocused();
    } finally {
        await closeElectronApp(app);
    }
});

test('@electron @a11y Stalker inline detail restores its card and shares season keyboard behavior', async ({
    dataDir,
}) => {
    const app = await launchElectronApp(dataDir);
    const page = app.mainWindow;
    try {
        // This account is the mock's fictional, locally illustrated catalog.
        await addStalkerPortal(page, {
            name: 'Synthetic Stalker Source',
            macAddress: '00:1A:79:00:00:07',
        });
        await page.getByRole('link', { name: 'Movies', exact: true }).click();
        await page.locator('.category-item').first().click();
        const grid = page.locator('app-grid-list');
        await expect(grid.locator('mat-card').first()).toBeVisible();
        const key = await grid
            .locator('mat-card')
            .first()
            .getAttribute('data-catalog-focus-key');
        const card = grid.locator(`[data-catalog-focus-key="${key}"]`);
        await card.focus();
        await page.keyboard.press('Enter');
        await expect(page.locator('app-portal-detail-shell h1')).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(card).toBeFocused();
        await card.focus();
        await page.keyboard.press('Enter');
        await expect(page.locator('app-portal-detail-shell h1')).toBeVisible();
        await page.getByTestId('workspace-header-back').focus();
        await page.keyboard.press('Enter');
        await expect(card).toBeFocused();
        await page.getByRole('link', { name: 'Series', exact: true }).click();
        await page.locator('.category-item').first().click();
        await grid.locator('mat-card').first().click();
        const tabs = page.locator('app-season-tabs [role="tab"]');
        await expect(tabs).toHaveCount(2);
        await tabs.first().focus();
        await page.keyboard.press('End');
        await expect(tabs.last()).toBeFocused();
        await expect(tabs.last()).toHaveAttribute('aria-selected', 'true');
        await page.keyboard.press('Tab');
        await page.keyboard.press('Shift+Tab');
        await expect(tabs.last()).toBeFocused();
    } finally {
        await closeElectronApp(app);
    }
});
