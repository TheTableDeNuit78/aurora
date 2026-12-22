import { copyFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    closeElectronApp,
    expect,
    goToDashboard,
    importM3uPlaylistFromNativeDialog,
    launchCompetingElectronInstance,
    launchElectronApp,
    m3uFixturePath,
    openSources,
    test,
    m3uChannels,
} from './electron-test-fixtures';

test.describe('Electron Native Playlist Import', () => {
    test('@m3u @electron imports an M3U playlist via the native file picker path, then opens one handed over by a second launch', async ({
        dataDir,
    }) => {
        const handedOver = join(dataDir, 'second-launch.m3u');
        copyFileSync(m3uFixturePath, handedOver);
        const app = await launchElectronApp(dataDir);

        try {
            await importM3uPlaylistFromNativeDialog(app, m3uFixturePath);

            await app.mainWindow.waitForURL(/\/workspace\/playlists\/.+/);
            await expect(m3uChannels(app.mainWindow)).toHaveCount(4);

            // From another page: the playlist handed over opens by itself.
            await goToDashboard(app.mainWindow);
            // The second process never gets a window: the single-instance guard
            // makes it quit and forwards its argv to the running app.
            const competing = await launchCompetingElectronInstance(dataDir, {
                appArgs: [handedOver],
            });

            expect(
                competing.timedOut,
                `Competing instance did not exit. stderr: ${competing.stderr}`
            ).toBe(false);

            await app.mainWindow.waitForURL(/\/workspace\/playlists\/.+/, {
                timeout: 30000,
            });
            await expect(m3uChannels(app.mainWindow)).toHaveCount(4);
        } finally {
            await closeElectronApp(app);
        }
    });

    test('@m3u @electron opens every playlist passed on the command line', async ({
        dataDir,
    }) => {
        // Mirrors a file-association double-click on Windows/Linux: the path
        // is the app's own argv, resolved and queued in the main process
        // before the renderer exists.
        // Selecting several playlists in a file manager is a single launch
        // with one argument per file, because the generated desktop entry
        // ends in `%U`. Stopping at the first would drop the rest.
        const secondPlaylist = join(dataDir, 'second-selection.m3u');
        copyFileSync(m3uFixturePath, secondPlaylist);

        const app = await launchElectronApp(dataDir, {
            appArgs: [m3uFixturePath, secondPlaylist],
        });

        try {
            await app.mainWindow.waitForURL(/\/workspace\/playlists\/.+/, {
                timeout: 30000,
            });
            // Whichever of the two is open: both hold the same 4 channels.
            await expect(m3uChannels(app.mainWindow)).toHaveCount(4);
            await openSources(app.mainWindow);
            await expect(
                app.mainWindow.locator('app-workspace-sources app-source-row')
            ).toHaveCount(2, { timeout: 30000 });
        } finally {
            await closeElectronApp(app);
        }
    });
});
