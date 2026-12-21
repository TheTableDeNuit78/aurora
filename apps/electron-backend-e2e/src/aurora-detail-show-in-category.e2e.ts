import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';

// ---------------------------------------------------------------------------
// « Afficher dans la catégorie » in a page's « ⋯ » (a defect met while doing
// C103 A on Series, Hugo, 21 Nov 2026 at 21:21: « meme les defauts rencontre
// sont aussi corriger ? »). The stored categories carry `id` and `name`; a
// title's `category_id` is that `id`. The film page read both shapes, the
// series page only the provider's (`category_id`, `category_name`): it never
// found its category, so the entry never came. Both pages now name the
// route's category, in the hint, and lead back to it.
// ---------------------------------------------------------------------------

const kinds = [
    {
        tab: 'bar-tab-movies',
        more: 'vod-more-menu',
        segment: 'vod',
        db: 'movies',
    },
    {
        tab: 'bar-tab-series',
        more: 'series-more-menu',
        segment: 'series',
        db: 'series',
    },
] as const;

test.describe('Aurora: « Show in category » in a page’s « ⋯ »', () => {
    test('names the category the page was opened from, on films and series, and leads back to it', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(300_000);
        await resetMockServers(request, ['xtream']);
        const app = await launchElectronApp(dataDir);
        const page = app.mainWindow;
        const cards = page.locator(
            'app-grid-list.category-content-grid--showcase mat-card'
        );
        try {
            await page.setViewportSize({ width: 1600, height: 900 });
            await addXtreamPortal(page);
            await waitForXtreamWorkspaceReady(page);
            for (const kind of kinds) {
                await page.getByTestId(kind.tab).click();
                await expect(cards.first()).toBeVisible({ timeout: 30_000 });
                await cards.first().click();
                const route = new RegExp(
                    `/xtreams/([^/]+)/${kind.segment}/([^/]+)/[^/]+$`
                );
                await expect(page).toHaveURL(route, { timeout: 30_000 });
                const [, playlistId, categoryId] = route.exec(page.url()) ?? [];
                const categoryName = await page.evaluate(
                    async ({ playlistId, type, categoryId }) => {
                        const rows = (await window.electron.dbGetCategories(
                            playlistId,
                            type
                        )) as { id: number; name: string }[];
                        return (
                            rows.find((row) => String(row.id) === categoryId)
                                ?.name ?? null
                        );
                    },
                    { playlistId, type: kind.db, categoryId }
                );
                expect(categoryName).toBeTruthy();

                // The trigger carries `data-testid`; `getByTestId` reads
                // `data-test-id` here, the menu panel's.
                await page.locator(`[data-testid="${kind.more}"]`).click();
                const entry = page.locator(
                    '[data-test-id="vod-menu-show-in-category"]'
                );
                await expect(entry).toBeVisible();
                await expect(entry.locator('.more-menu__label')).toHaveText(
                    'Show in category'
                );
                await expect(entry.locator('.more-menu__hint')).toHaveText(
                    categoryName ?? ''
                );
                await entry.click();
                await expect(page).toHaveURL(
                    new RegExp(
                        `/xtreams/${playlistId}/${kind.segment}/${categoryId}$`
                    ),
                    { timeout: 30_000 }
                );
            }
        } finally {
            await closeElectronApp(app);
        }
    });
});
