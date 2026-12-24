import type { Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    openSettings,
    openSettingsSection,
    openWorkspaceSection,
    resetMockServers,
    saveSettings,
    setSwitch,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import {
    holdIpcChannel,
    launchElectronWithChannelHolds,
} from './ipc-channel-hold';
import {
    expectRendererReloadedOnRoute,
    reloadFromMainProcess,
} from './renderer-reload.support';
import { xtreamPlaylistIdFromUrl } from './xtream-import-wait';

// ---------------------------------------------------------------------------
// 3R-FR-SEUL-DEFAUTS-F5 (C414 A; Hugo, 8 Dec 2026 at 19:40: « pour serie il
// me dit que j'ai uneseule categorie affiche donc defaut […] quand je decoche
// pour film j'ai que du fracnais et pas toutes les langues donc defuats » ;
// 21:12: « si j'active ou si je desactive ca montre ou se cache et je cache
// jamais de categori »). On his PC, categories were hidden in the database —
// 122 film ones of another language, 22 French series ones and 3 « KIDS »
// naming no language — and switching "Show French content only" never showed
// them. Now saving the switch shows the hidden ones the option keeps: ticked,
// French or naming no language; unticked, all of them; « Undo » hides exactly
// them again. The `ecoute` account: films « VOD - ACTION » and « VOD -
// DOCUMENTAIRE [NL] », series « SERIES - DRAME » and « SERIES - KRIMI [DE] »
// (`apps/xtream-mock-server/src/app/scenario-fixtures.ts`).
// ---------------------------------------------------------------------------

const DUTCH_FILMS = 'VOD - DOCUMENTAIRE [NL]';
const DRAMA_SERIES = 'SERIES - DRAME';
const EVERY_CATEGORY = 'DB_GET_ALL_CATEGORIES';

interface StoredCategory {
    id: number;
    name: string;
    hidden: boolean | number;
}

/** The column's category names. */
function columnNames(page: Page): Promise<string[]> {
    return page.evaluate(() =>
        [
            ...document.querySelectorAll<HTMLElement>(
                'app-workspace-context-panel .category-item[data-category-id]'
            ),
        ].map(
            (item) =>
                item.getAttribute('title') ??
                item.querySelector('.nav-item-label')?.textContent?.trim() ??
                ''
        )
    );
}

/** Whether the database holds the category hidden. */
function storedHidden(
    page: Page,
    playlistId: string,
    type: 'movies' | 'series',
    name: string
): Promise<boolean> {
    return page.evaluate(
        async ({ id, type, name }) => {
            const rows = (await window.electron.dbGetAllCategories(
                id,
                type
            )) as StoredCategory[];
            const row = rows.find((category) => category.name === name);
            if (!row) throw new Error(`${type}: no « ${name} »`);
            return !!row.hidden;
        },
        { id: playlistId, type, name }
    );
}

async function saveFrenchContentOnly(page: Page, on: boolean): Promise<void> {
    await openSettings(page);
    await openSettingsSection(page, 'general');
    const toggle = page.locator(
        '[data-test-id="show-french-content-only-toggle"] [role="switch"]'
    );
    await toggle.scrollIntoViewIfNeeded();
    await setSwitch(toggle, on);
    await saveSettings(page);
}

test.describe('Aurora: switching "Show French content only" shows the hidden categories it keeps', () => {
    test('unticked shows every hidden one, « Undo » hides them again, ticked shows the French and language-less ones', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(240_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronWithChannelHolds(dataDir, [
            EVERY_CATEGORY,
        ]);
        const page = app.mainWindow;
        const snackBar = (text: string) =>
            page.locator('mat-snack-bar-container').filter({ hasText: text });
        try {
            await page.setViewportSize({ width: 1600, height: 900 });
            await addXtreamPortal(page, {
                username: 'ecoute',
                password: 'ecoute',
            });
            await waitForXtreamWorkspaceReady(page);
            const playlistId = xtreamPlaylistIdFromUrl(page.url()) as string;
            expect(playlistId).toBeTruthy();
            const hidden = (type: 'movies' | 'series', name: string) =>
                storedHidden(page, playlistId, type, name);

            await openWorkspaceSection(page, 'Series');
            await expect(page).toHaveURL(/\/series/, { timeout: 30_000 });
            await expect
                .poll(() => columnNames(page), { timeout: 30_000 })
                .toContain(DRAMA_SERIES);

            // Hidden in the database, as on Hugo's PC: a Dutch film one and
            // a series one naming no language.
            await page.evaluate(
                async ({ id, wanted }) => {
                    for (const [type, name] of wanted) {
                        const rows = (await window.electron.dbGetAllCategories(
                            id,
                            type
                        )) as StoredCategory[];
                        const ids = rows
                            .filter((row) => row.name === name)
                            .map((row) => row.id);
                        if (ids.length !== 1)
                            throw new Error(`${type}: ${ids.length} « ${name} »`);
                        const saved =
                            await window.electron.dbUpdateCategoryVisibility(
                                ids,
                                true
                            );
                        if (saved?.success !== true)
                            throw new Error(`${type}: not hidden`);
                    }
                },
                {
                    id: playlistId,
                    wanted: [
                        ['movies', DUTCH_FILMS],
                        ['series', DRAMA_SERIES],
                    ] as const,
                }
            );
            await reloadFromMainProcess(app);
            await expectRendererReloadedOnRoute(page, /\/series/);
            await openWorkspaceSection(page, 'Series');
            await expect
                .poll(() => columnNames(page), { timeout: 30_000 })
                .not.toContain(DRAMA_SERIES);

            // Unticked: every hidden one shows, says how many, « Undo ».
            await saveFrenchContentOnly(page, false);
            const shownTwo = snackBar(
                'Settings saved · 2 hidden categories show again'
            );
            await expect(shownTwo).toHaveCount(1, { timeout: 15_000 });
            expect(await hidden('movies', DUTCH_FILMS)).toBe(false);
            expect(await hidden('series', DRAMA_SERIES)).toBe(false);

            // « Undo »: exactly those two are hidden again.
            await shownTwo.getByRole('button', { name: 'Undo' }).click();
            await expect
                .poll(() => hidden('movies', DUTCH_FILMS), { timeout: 15_000 })
                .toBe(true);
            await expect
                .poll(() => hidden('series', DRAMA_SERIES), { timeout: 15_000 })
                .toBe(true);

            // Ticked: the series naming no language shows; the Dutch films
            // stay hidden.
            await saveFrenchContentOnly(page, true);
            await expect(
                snackBar('Settings saved · 1 hidden category shows again')
            ).toHaveCount(1, { timeout: 15_000 });
            expect(await hidden('series', DRAMA_SERIES)).toBe(false);
            expect(await hidden('movies', DUTCH_FILMS)).toBe(true);
            await openWorkspaceSection(page, 'Series');
            await expect(page).toHaveURL(/\/series/, { timeout: 30_000 });
            await expect
                .poll(() => columnNames(page), { timeout: 30_000 })
                .toContain(DRAMA_SERIES);

            // Under « All », the column says the German one is kept off it.
            // Left and opened again, it says so before the base answers, and
            // the categories under it do not move once it has; the next
            // launch too (5-CATEGORIES-LIGNE-AUTRE-LANGUE-TARD-F3).
            const kept = page
                .locator('app-workspace-context-panel')
                .getByTestId('context-foreign-hidden-chip');
            const drama = page
                .locator(
                    'app-workspace-context-panel .category-item[data-category-id]'
                )
                .filter({ hasText: DRAMA_SERIES });
            const line = '1 in another language';
            await expect(kept).toContainText(line, { timeout: 15_000 });
            const place = await drama.boundingBox();
            expect(place).not.toBeNull();
            await openWorkspaceSection(page, 'Movies');
            await expect(page).toHaveURL(/\/vod/, { timeout: 30_000 });
            await expect(drama).toHaveCount(0, { timeout: 30_000 });
            let every = await holdIpcChannel(app, EVERY_CATEGORY);
            await openWorkspaceSection(page, 'Series');
            await expect(drama).toBeVisible({ timeout: 30_000 });
            await every.waitUntilHeld();
            await page.screenshot({
                path: test.info().outputPath('series-ligne-avant-la-base.png'),
            });
            expect(await drama.boundingBox()).toEqual(place);
            await expect(kept).toContainText(line);
            await every.release();

            every = await holdIpcChannel(app, EVERY_CATEGORY);
            await reloadFromMainProcess(app);
            await expectRendererReloadedOnRoute(page, /\/series/);
            await openWorkspaceSection(page, 'Series');
            await expect(drama).toBeVisible({ timeout: 30_000 });
            await expect(kept).toContainText(line);
            await every.release();
            await expect(kept).toContainText(line);
        } finally {
            await closeElectronApp(app);
        }
    });
});
