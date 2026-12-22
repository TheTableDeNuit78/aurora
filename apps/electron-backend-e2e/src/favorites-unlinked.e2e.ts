import {
    addXtreamPortal,
    clearCurrentUnifiedCollection,
    closeElectronApp,
    contentCardByTitle,
    expect,
    launchElectronApp,
    openGlobalFavorites,
    openSources,
    resetMockServers,
    test,
} from './electron-test-fixtures';
import { waitForNativeXtreamSource } from './xtream-selection.e2e-support';

/**
 * A favorite whose title the catalog no longer has stays listed, and leaves
 * by its heart or with « Clear all ». It was proven at the end of the
 * favorites synchronization test, on a PC linked to a server: the PC no
 * longer links to one (C572 A), its own library keeps the proof.
 */
test('@persistence @xtream @electron removes favorites the catalog no longer has, by their heart then all together', async ({
    dataDir,
    request,
}) => {
    await resetMockServers(request, ['xtream']);
    const app = await launchElectronApp(dataDir);
    const page = app.mainWindow;
    const title = 'Synthetic unlinked favorites';
    const first = 'Synthetic local unlinked favorite';
    const second = 'Synthetic second unlinked favorite';
    try {
        await addXtreamPortal(page, {
            name: title,
            username: 'marketing2',
            password: 'marketing2',
        });
        const id = await waitForNativeXtreamSource(page, title);
        const saved = () =>
            page.evaluate(
                (id) => window.electron.dbGetFavoritesForBackup(id),
                id
            );
        const restore = async (titles: string[]) => {
            const result = await page.evaluate(
                ({ id, titles }) =>
                    window.electron.dbRestoreXtreamFavorites(
                        id,
                        titles.map((title, index) => ({
                            xtreamId: 99999990 + index,
                            contentType: 'movie' as const,
                            snapshot: { title },
                        }))
                    ),
                { id, titles }
            );
            expect(result.success).toBe(true);
            return saved();
        };

        const [row] = await restore([first]);
        // No catalog row behind it: only the favorite itself.
        expect(row.id).toBeNull();
        expect(row.favorite_id).toBeTruthy();
        await openGlobalFavorites(page);
        const card = contentCardByTitle(page, first);
        await expect(card).toBeVisible();
        await card
            .getByRole('button', { name: /remove from favorites/i })
            .click();
        await expect(card).toHaveCount(0);
        expect(await saved()).toHaveLength(0);

        await openSources(page);
        expect(await restore([first, second])).toHaveLength(2);
        await openGlobalFavorites(page);
        await expect(contentCardByTitle(page, second)).toBeVisible();
        await clearCurrentUnifiedCollection(page);
        expect(await saved()).toHaveLength(0);
    } finally {
        await closeElectronApp(app);
    }
});
