import type { Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    openSettings,
    openSettingsSection,
    resetMockServers,
    saveSettings,
    setSwitch,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import { readVisibleSidebarCategories } from './sidebar-categories.e2e-support';
import { liveChannels } from './xtream-live-format.fixture';

// ---------------------------------------------------------------------------
// Idea 7 (Hugo, 22 Nov 2026 at 14:56, C104 A+B): « tout les faux titres ,
// cadres sup […] il faut pas sup des chaines ou des faux titres alors quils
// donnent un live ». The `cadres` portal frames its names as Hugo's provider
// does: « ##### GENERAL ##### » and « ##### SPORT ##### » head each block
// with no guide nor archive, « ##### LIVE EVENT ##### » has a guide, and
// « CAFR - LCN HD » is sent with and without « ◉ ». Réglages › Général
// brings the hidden titles back (C104 B: « il faut pas sup des chaines ou
// quoi ou des faux titres alors quils donnent un live »): « Montrer les faux
// titres de Direct », off by default.
// ---------------------------------------------------------------------------

const rootTiles = (page: Page) =>
    page.locator('app-grid-list.live-all-items-grid mat-card.grid-card--tile');

/** The channel names the tiles carry, first part of their label, in order. */
const tileNamesInOrder = (page: Page) =>
    rootTiles(page).evaluateAll((tiles) =>
        tiles.map((tile) =>
            (tile.getAttribute('aria-label') ?? '').split(',')[0].trim()
        )
    );

/** The same names, sorted here: what is shown, whatever the grid's sort. */
const tileNames = async (page: Page) => (await tileNamesInOrder(page)).sort();

/** The number « N résultat(s) » says, its thousands' spaces read away. */
async function resultCount(page: Page): Promise<number> {
    const text = await page.getByTestId('live-result-count').innerText();
    return Number(text.replace(/[^\d]/gu, ''));
}

async function setSectionTitlesShown(page: Page, on: boolean): Promise<void> {
    await openSettings(page);
    await openSettingsSection(page, 'general');
    const toggle = page.locator(
        '[data-test-id="show-live-section-titles-toggle"] [role="switch"]'
    );
    await toggle.scrollIntoViewIfNeeded();
    await setSwitch(toggle, on);
    await saveSettings(page);
}

/** The provider's categories (numeric ids), with their counts. */
async function providerCategories(page: Page) {
    return (await readVisibleSidebarCategories(page)).filter((category) =>
        /^\d+$/u.test(category.id)
    );
}

test.describe('Aurora: Direct without frames nor section titles (idea 7)', () => {
    test('writes the names without their frames and leaves out the titles that play nothing, until the settings bring them back', async ({
        dataDir,
        request,
    }, testInfo) => {
        test.setTimeout(240_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        // What Direct shows of the portal's eight rows.
        const hidden = [
            'FR DISNEY+ 5',
            'FR FRANCE 2',
            'FR TF1 FHD',
            'LIVE EVENT',
            'Québec LCN HD',
        ];
        try {
            await page.setViewportSize({ width: 1600, height: 900 });
            await addXtreamPortal(page, {
                username: 'cadres',
                password: 'cadres',
            });
            await waitForXtreamWorkspaceReady(page);
            await page.getByTestId('bar-tab-live').click();
            await expect(rootTiles(page).first()).toBeVisible({
                timeout: 60_000,
            });

            await test.step('« Tout »: the names without frames, sorted as read, and the categories’ counts', async () => {
                // Eight rows, five tiles: GENERAL and SPORT are gone, LIVE EVENT
                // (it has a guide) stays, and LCN HD with or without « ◉ » is
                // one channel (idea 3). No « # » nor « ◉ » is left; « CAFR » is
                // framed « Québec » before its name, as « FR » is (#18).
                await expect
                    .poll(() => tileNames(page), { timeout: 30_000 })
                    .toEqual(hidden);
                await expect.poll(() => resultCount(page)).toBe(5);
                await page.mouse.move(0, 0);
                await page.screenshot({
                    path: testInfo.outputPath('direct-cadres-tout.png'),
                });

                // A-Z reads the names as the tiles write them: « LIVE EVENT »
                // under L, after the C and F names — no longer first for its
                // « # ». Then back to the provider's order.
                const sort = page
                    .locator('app-live-showcase-toolbar')
                    .getByTestId('live-sort-select');
                await sort.selectOption('name-asc');
                await expect
                    .poll(async () => (await tileNamesInOrder(page)).at(-1))
                    .toBe('LIVE EVENT');
                // Filed by the provider's name, « CAFR - LCN HD », under C.
                expect((await tileNamesInOrder(page))[0]).toBe('Québec LCN HD');
                await sort.selectOption('name-desc');
                await expect
                    .poll(async () => (await tileNamesInOrder(page))[0])
                    .toBe('LIVE EVENT');
                await sort.selectOption('server');

                // The categories count what they show: 3 of 4, then 2 of 4.
                await expect
                    .poll(
                        async () =>
                            (await providerCategories(page)).map(
                                (category) => category.itemCount
                            ),
                        { timeout: 30_000 }
                    )
                    .toEqual([3, 2]);
            });

            // Before a channel plays: left while one does, Direct keeps it in
            // the PC's mini.
            await test.step('« Montrer les faux titres de Direct » is off by default, brings the section titles back, then hides them again', async () => {
                // Off by default, under its search anchor in the Channels card.
                await openSettings(page);
                await openSettingsSection(page, 'general');
                const toggle = page.locator(
                    '[data-setting-id="show-live-section-titles"] [data-test-id="show-live-section-titles-toggle"] [role="switch"]'
                );
                await toggle.scrollIntoViewIfNeeded();
                await expect(toggle).toHaveAttribute('aria-checked', 'false');
                await page.screenshot({
                    path: testInfo.outputPath('reglages-faux-titres.png'),
                });

                await setSectionTitlesShown(page, true);
                await page.getByTestId('bar-tab-live').click();
                await expect
                    .poll(() => tileNames(page), { timeout: 30_000 })
                    .toEqual([...hidden, 'GENERAL', 'SPORT'].sort());

                await setSectionTitlesShown(page, false);
                await page.getByTestId('bar-tab-live').click();
                await expect
                    .poll(() => tileNames(page), { timeout: 30_000 })
                    .toEqual(hidden);
            });

            await test.step('a category, and the title of the channel that plays, without frames', async () => {
                const [, second] = await providerCategories(page);
                await page
                    .locator(
                        `app-workspace-context-panel .category-item[data-category-id="${second.id}"]`
                    )
                    .click();
                await expect(liveChannels(page)).toHaveCount(2, {
                    timeout: 30_000,
                });
                const shown = await liveChannels(page).allInnerTexts();
                expect(shown.join(' ')).not.toMatch(/[#◉]/u);

                // The playing channel's title is written without its frame too:
                // the row kept for LCN HD is the first sent, « CAFR - LCN HD ◉ ».
                // Under the inline player, the guide's heading writes the title
                // the player is given (`activePlayback().title`).
                await liveChannels(page)
                    .filter({ hasText: 'LCN HD' })
                    .first()
                    .click();
                const title = page.locator('.epg-timeline__heading b').first();
                await expect(title).toHaveText('CAFR - LCN HD', {
                    timeout: 30_000,
                });
                await expect(title).not.toContainText('◉');
                await page.mouse.move(0, 0);
                await page.screenshot({
                    path: testInfo.outputPath('direct-cadres-lecteur.png'),
                });
            });
        } finally {
            await closeElectronApp(app);
        }
    });
});
