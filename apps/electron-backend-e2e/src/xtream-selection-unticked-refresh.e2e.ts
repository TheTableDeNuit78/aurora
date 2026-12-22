import type { Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    expectRefreshInPlace,
    launchElectronApp,
    openSourceEditor,
    openSources,
    refreshSource,
    saveSourceDialog,
    test,
    waitForSourceRowIdle,
} from './electron-test-fixtures';
import {
    catalogActions,
    recordCatalogRequests,
    waitForNativeXtreamSource,
} from './xtream-selection.e2e-support';

/** The titles stored per type, the unticked types included. */
const storedTitles = (page: Page, id: string) =>
    page.evaluate(
        async (id) =>
            (await window.electron.dbCountContentByType?.(id)) ?? null,
        id
    );

const importStatus = (page: Page, id: string, type: string) =>
    page.evaluate(
        ({ id, type }) =>
            window.electron.dbGetAppState(`xtream-import-status:${id}:${type}`),
        { id, type }
    );

/** The channels of the account's history and favorites. */
const savedChannels = (page: Page, id: string) =>
    page.evaluate(
        async (id) => ({
            recent: (
                await window.electron.dbGetRecentItems(id, { all: true })
            ).map((row) => row.xtream_id),
            favorites: (await window.electron.dbGetFavorites(id)).map(
                (row) => row.xtream_id
            ),
        }),
        id
    );

// 3R-TYPE-DECOCHE-CATALOGUE-JAMAIS-RETIRE-F4, C597 B (Hugo, 20 Dec 2026:
// « 597B. »): the re-import empties the ticked types only, so « Refresh »
// found the unticked catalog again and asked to import everything again,
// every time. It now updates the ticked types in place and asks nothing.
test('a type unticked since its import stays stored, hidden, its history and favorite whole: every refresh is in place, and nothing is lost once it is ticked again', async ({
    dataDir,
}) => {
    test.setTimeout(180_000);
    const title = 'Unticked channels';
    const recorder = await recordCatalogRequests();
    const app = await launchElectronApp(dataDir);
    const page = app.mainWindow;
    try {
        await addXtreamPortal(page, {
            name: title,
            serverUrl: recorder.url,
            username: 'performance',
            password: 'performance',
            contentTypes: ['live', 'movie'],
        });
        const id = await waitForNativeXtreamSource(page, title);
        for (const type of ['live', 'movie'])
            await expect
                .poll(() => importStatus(page, id, type), { timeout: 60_000 })
                .toBe('completed');
        const channel = await page.evaluate(async (id) => {
            const [channel] = await window.electron.dbGetContent(id, 'live');
            await window.electron.dbAddRecentItem(channel.id, id);
            await window.electron.dbAddFavorite(channel.id, id);
            return channel.xtream_id;
        }, id);
        const before = await storedTitles(page, id);
        expect(before?.live).toBeGreaterThan(0);
        expect(before?.movie).toBeGreaterThan(0);

        await openSources(page);
        await waitForSourceRowIdle(page, title);
        const unticking = await openSourceEditor(page, title);
        await unticking
            .getByTestId('xtream-load-live')
            .getByRole('checkbox')
            .uncheck();
        await saveSourceDialog(page, unticking);

        // The defect: the second one asked again, as the first.
        for (let time = 0; time < 2; time++) {
            await openSources(page);
            await waitForSourceRowIdle(page, title);
            recorder.actions.length = 0;
            await expectRefreshInPlace(page, title, () =>
                refreshSource(page, title)
            );
            // Films read, never the unticked channels.
            expect(catalogActions(recorder.actions).sort()).toEqual([
                'get_vod_categories',
                'get_vod_streams',
            ]);
            // read once: the refresh has ended, a retry would hide a loss
            expect(await storedTitles(page, id)).toEqual(before);
            // read once: the same
            expect(await savedChannels(page, id)).toEqual({
                recent: [channel],
                favorites: [channel],
            });
        }

        await openSources(page);
        await waitForSourceRowIdle(page, title);
        const ticking = await openSourceEditor(page, title);
        await ticking
            .getByTestId('xtream-load-live')
            .getByRole('checkbox')
            .check();
        await saveSourceDialog(page, ticking);
        await expect
            .poll(() => importStatus(page, id, 'live'), { timeout: 60_000 })
            .toBe('completed');
        await expect
            .poll(() => savedChannels(page, id), { timeout: 30_000 })
            .toEqual({ recent: [channel], favorites: [channel] });
        await expect
            .poll(() => storedTitles(page, id), { timeout: 30_000 })
            .toEqual(before);
    } finally {
        await closeElectronApp(app);
        await recorder.close();
    }
});
