import type { Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    openWorkspaceSection,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import {
    expectRendererReloadedOnRoute,
    reloadFromMainProcess,
} from './renderer-reload.support';
import { xtreamPlaylistIdFromUrl } from './xtream-import-wait';

// ---------------------------------------------------------------------------
// 3R-CATEGORIES-FR-CACHEES C (C406 C, Hugo, 8 Dec 2026 at 08:18: « 406 c et
// b »). On Hugo's PC his 16 French film categories and 21 series ones were
// hidden while "Show French content only" was on: Films showed « Tout » and
// « Aussi en français » only, and he could not tell why. Now, with every
// French category of Films or Séries hidden, the column says so at its top
// with one button that shows them again — undoable, and nothing changes
// without his click. The `prefixes` account names 16 categories of each
// type as providers do; 5 of them are « FR - ».
// ---------------------------------------------------------------------------

const FRENCH = [
    'FR - Action',
    'FR - Comédie',
    'FR - Drame',
    'FR - Enfants',
    'FR - Policier',
];

interface StoredCategory {
    id: number;
    name: string;
    hidden: boolean | number;
}

/** The column's category names, in order. */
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

/** The French ones of the column, each counted once. */
async function frenchInColumn(page: Page): Promise<string[]> {
    const names = new Set(await columnNames(page));
    return FRENCH.filter((name) => names.has(name));
}

/** What the database says of the French categories: hidden or not. */
function storedFrench(
    page: Page,
    playlistId: string,
    type: 'movies' | 'series'
): Promise<{ name: string; hidden: boolean }[]> {
    return page.evaluate(
        async ({ id, type, french }) =>
            (
                (await window.electron.dbGetAllCategories(
                    id,
                    type
                )) as StoredCategory[]
            )
                .filter((row) => french.includes(row.name))
                .map((row) => ({ name: row.name, hidden: !!row.hidden }))
                .sort((a, b) => a.name.localeCompare(b.name)),
        { id: playlistId, type, french: FRENCH }
    );
}

const allHidden = (hidden: boolean) =>
    [...FRENCH]
        .sort((a, b) => a.localeCompare(b))
        .map((name) => ({ name, hidden }));

test.describe('Aurora: the column says when every French category is hidden', () => {
    test('Films says it at the top of its column; « Show them » brings them back, « Undo » hides them again', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(240_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        const notice = page
            .locator('app-workspace-context-panel')
            .getByTestId('context-french-hidden-notice');
        const show = notice.getByTestId('context-french-hidden-show');
        try {
            await page.setViewportSize({ width: 1600, height: 900 });
            await addXtreamPortal(page, {
                username: 'prefixes',
                password: 'prefixes',
            });
            await waitForXtreamWorkspaceReady(page);
            const playlistId = xtreamPlaylistIdFromUrl(page.url());
            if (!playlistId)
                throw new Error('Xtream playlist route is missing');

            // Films shown as they come: no word.
            await openWorkspaceSection(page, 'Movies');
            await expect(page).toHaveURL(/\/vod/, { timeout: 30_000 });
            await expect
                .poll(() => frenchInColumn(page), { timeout: 30_000 })
                .toEqual(FRENCH);
            await expect(notice).toHaveCount(0);

            // Every French category hidden, films and series, as on
            // Hugo's PC; the app reads them again from its database.
            await page.evaluate(
                async ({ id, french }) => {
                    for (const type of ['movies', 'series']) {
                        const rows = (await window.electron.dbGetAllCategories(
                            id,
                            type
                        )) as StoredCategory[];
                        const ids = rows
                            .filter((row) => french.includes(row.name))
                            .map((row) => row.id);
                        if (ids.length !== french.length)
                            throw new Error(`${type}: ${ids.length} French`);
                        const saved =
                            await window.electron.dbUpdateCategoryVisibility(
                                ids,
                                true,
                                true
                            );
                        if (saved?.success !== true)
                            throw new Error(`${type}: not hidden`);
                    }
                },
                { id: playlistId, french: FRENCH }
            );
            // The packaged renderer is a routed file:// page: page.reload()
            // finds no file there; the main process reloads it on its route.
            await reloadFromMainProcess(app);
            await expectRendererReloadedOnRoute(page, /\/vod/);
            await openWorkspaceSection(page, 'Movies');
            await expect(page).toHaveURL(/\/vod/, { timeout: 30_000 });

            // The word, at the top of the column, with its number.
            await expect(notice).toBeVisible({ timeout: 30_000 });
            await expect(notice).toContainText('5');
            await expect(notice).not.toContainText('WORKSPACE.CONTEXT');
            expect(await frenchInColumn(page)).toEqual([]);
            // Above the list, under the column's header.
            const list = page.locator(
                'app-workspace-context-panel app-workspace-context-category-view'
            );
            const header = page.locator(
                'app-workspace-context-panel .context-header'
            );
            await expect(list).toBeVisible();
            const noticeBox = await notice.boundingBox();
            const listBox = await list.boundingBox();
            const headerBox = await header.boundingBox();
            if (!noticeBox || !listBox || !headerBox)
                throw new Error('The column has no layout');
            expect(noticeBox.y).toBeGreaterThanOrEqual(
                headerBox.y + headerBox.height - 1
            );
            expect(noticeBox.y + noticeBox.height).toBeLessThanOrEqual(
                listBox.y + 1
            );

            // One click: the five are back in the column, and in the base.
            await show.click();
            await expect(notice).toHaveCount(0, { timeout: 15_000 });
            await expect
                .poll(() => frenchInColumn(page), { timeout: 30_000 })
                .toEqual(FRENCH);
            expect(await storedFrench(page, playlistId, 'movies')).toEqual(
                allHidden(false)
            );
            // Séries is untouched by Films' click.
            expect(await storedFrench(page, playlistId, 'series')).toEqual(
                allHidden(true)
            );

            // « N categories shown again », with « Undo »: hidden again.
            const snackBar = page
                .locator('mat-snack-bar-container')
                .filter({ hasText: '5' });
            await expect(snackBar).toHaveCount(1, { timeout: 10_000 });
            await expect(snackBar).not.toContainText('WORKSPACE.CONTEXT');
            await snackBar.getByRole('button').click();
            await expect(notice).toBeVisible({ timeout: 15_000 });
            await expect
                .poll(() => frenchInColumn(page), { timeout: 30_000 })
                .toEqual([]);
            expect(await storedFrench(page, playlistId, 'movies')).toEqual(
                allHidden(true)
            );

            // Read from the base, not kept in memory: after a reload, the
            // word is still there — and Séries says it too.
            await reloadFromMainProcess(app);
            await expectRendererReloadedOnRoute(page, /\/vod/);
            await openWorkspaceSection(page, 'Movies');
            await expect(notice).toBeVisible({ timeout: 30_000 });
            await openWorkspaceSection(page, 'Series');
            await expect(page).toHaveURL(/\/series/, { timeout: 30_000 });
            await expect(notice).toBeVisible({ timeout: 30_000 });
            await expect(notice).toContainText('5');
        } finally {
            await closeElectronApp(app);
        }
    });
});
