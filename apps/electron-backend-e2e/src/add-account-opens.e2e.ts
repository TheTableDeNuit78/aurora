import type { Page } from '@playwright/test';
import {
    addStalkerPortal,
    addXtreamPortal,
    buildM3uContent,
    closeElectronApp,
    createMutableTextServer,
    expect,
    importM3uPlaylistFromNativeDialog,
    importM3uPlaylistFromUrl,
    m3uFixturePath,
    openSources,
    openWorkspaceSection,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import {
    delayIpcChannel,
    launchElectronWithChannelHolds,
} from './ipc-channel-hold';

// ---------------------------------------------------------------------------
// The add dialog closes before the account is in the database, and the app
// opens the account only after. On a slow machine, a test that clicked a tab
// in between was taken to the account instead (`untilNewAccountOpens`). Every
// write of an account waits here, as on that machine.
// ---------------------------------------------------------------------------

const accountWrite = 'DB_UPSERT_APP_PLAYLIST';
const writeDelayMs = 1500;

async function accountIds(page: Page): Promise<string[]> {
    return page.evaluate(async () =>
        (await window.electron.dbGetAppPlaylistMetas()).map(({ _id }) => _id)
    );
}

test.describe('An account just added', () => {
    test('is open when each of the four add helpers returns @electron @m3u @xtream @stalker', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(120_000);
        await resetMockServers(request, ['xtream', 'stalker']);
        const list = await createMutableTextServer(
            buildM3uContent([
                {
                    name: 'Added by address',
                    url: 'https://streams.example.test/added.m3u8',
                },
            ]),
            { resourcePath: '/added.m3u' }
        );
        const app = await launchElectronWithChannelHolds(dataDir, [
            accountWrite,
        ]);
        const page = app.mainWindow;

        try {
            await delayIpcChannel(app, accountWrite, writeDelayMs);
            const adds: [route: string, add: () => Promise<void>][] = [
                [
                    'playlists',
                    () =>
                        importM3uPlaylistFromNativeDialog(app, m3uFixturePath),
                ],
                ['xtreams', () => addXtreamPortal(page)],
                ['stalker', () => addStalkerPortal(page)],
                [
                    'playlists',
                    () => importM3uPlaylistFromUrl(page, list.resourceUrl),
                ],
            ];

            for (const [route, add] of adds) {
                const before = await accountIds(page);
                await add();
                const openedAt = page.url();
                const added = (await accountIds(page)).filter(
                    (id) => !before.includes(id)
                );
                expect(added).toHaveLength(1);
                expect(openedAt).toContain(`/workspace/${route}/${added[0]}`);
            }
        } finally {
            await closeElectronApp(app);
            await list.close();
        }
    });

    test('leaves alone the tab clicked right after its add @electron @xtream @stalker', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(120_000);
        await resetMockServers(request, ['xtream', 'stalker']);
        const app = await launchElectronWithChannelHolds(dataDir, [
            accountWrite,
        ]);
        const page = app.mainWindow;

        try {
            await addXtreamPortal(page, { name: 'First account' });
            await waitForXtreamWorkspaceReady(page);
            const [first] = await accountIds(page);

            await delayIpcChannel(app, accountWrite, writeDelayMs);
            await addXtreamPortal(page, { name: 'Second account' });
            await openWorkspaceSection(page, 'Live TV');
            // The late opening, if any, has come by then.
            await page.waitForTimeout(writeDelayMs * 2);
            await expect(page).toHaveURL(/\/workspace\/xtreams\/[^/]+\/live/);
            expect(page.url()).not.toContain(first);

            await addStalkerPortal(page);
            await openSources(page);
            await page.waitForTimeout(writeDelayMs * 2);
            await expect(page).toHaveURL(/\/workspace\/sources(?:\?.*)?$/);
        } finally {
            await closeElectronApp(app);
        }
    });
});
