import { existsSync, mkdirSync, readFileSync, statSync } from 'fs';
import { basename, join } from 'path';
import type { Page } from '@playwright/test';
import {
    addXtreamPortal,
    closeElectronApp,
    expect,
    launchElectronApp,
    resetMockServers,
    test,
    waitForXtreamWorkspaceReady,
} from './electron-test-fixtures';
import {
    createInterruptedNoValidatorServer,
    createInterruptedRangeServer,
    INTERRUPTED_RANGE_SERVER_ETAG,
    startDownload,
} from './downloads.e2e-support';
import { expectFilmFinishedOnDisk } from './downloads-disk.helpers';
import { openDownloads } from './workspace-bar.helpers';

async function openDownloadsPage(page: Page): Promise<void> {
    await openDownloads(page);
    await page.waitForURL(/\/workspace\/downloads(?:\?.*)?$/);
}

async function getPlaylistId(page: Page, title: string): Promise<string> {
    const playlists = await page.evaluate(
        async () => (await window.electron?.dbGetAppPlaylistMetas?.()) ?? []
    );
    const playlist = playlists.find((entry) => entry.title === title);
    expect(playlist, `playlist "${title}" should exist`).toBeDefined();
    return playlist?._id ?? '';
}

async function useDownloadsFolder(
    app: Awaited<ReturnType<typeof launchElectronApp>>,
    folder: string
): Promise<void> {
    mkdirSync(folder, { recursive: true });
    await app.electronApp.evaluate(({ dialog }, target) => {
        dialog.showOpenDialog = async () =>
            ({
                canceled: false,
                filePaths: [target],
            }) as Awaited<ReturnType<typeof dialog.showOpenDialog>>;
    }, folder);
    await app.mainWindow.getByRole('button', { name: 'Change Folder' }).click();
    // The folder is authorized once the dialog has answered: a download
    // started before is refused (« not authorized by a native folder
    // dialog », seen here on 15 and 18 Dec 2026, as in downloads.e2e.ts).
    await expect(app.mainWindow.getByTestId('downloads-folder')).toContainText(
        basename(folder)
    );
}

/**
 * Downloads a film from `server`, cut once its first bytes are on the disk:
 * the interruption never surfaces as a failure, the runtime reconnects on its
 * own and finishes the transfer — the film is on « Sur le disque » (C214 a: a
 * finished file is no row), byte for byte. Returns the request that resumed.
 */
async function interruptedDownload(
    page: Page,
    server: Awaited<ReturnType<typeof createInterruptedRangeServer>>,
    seed: {
        playlistId: string;
        xtreamId: number;
        title: string;
        downloadFolder: string;
    }
) {
    const downloadId = await startDownload(page, {
        ...seed,
        contentType: 'vod',
        url: server.url,
    });
    const file = join(seed.downloadFolder, `${seed.title}.mp4`);
    const partialPath = `${file}.part`;
    await expect
        .poll(() => (existsSync(partialPath) ? statSync(partialPath).size : 0))
        .toBe(server.interruptedBytes);
    server.interrupt();

    await expectFilmFinishedOnDisk(page, seed.playlistId, downloadId);
    expect(readFileSync(file).equals(server.payload)).toBe(true);
    return server.requests.find((entry) => entry.range);
}

test.describe('Electron download reliability', () => {
    test('@downloads @electron reconnects a network-interrupted download and resumes it with Range and If-Range, or without a validator by verifying the byte overlap', async ({
        dataDir,
        request,
    }) => {
        test.setTimeout(120_000);
        await resetMockServers(request, ['xtream']);
        const rangeServer = await createInterruptedRangeServer();
        const noValidatorServer = await createInterruptedNoValidatorServer();
        const app = await launchElectronApp(dataDir);

        try {
            const page = app.mainWindow;
            await addXtreamPortal(page, {
                name: 'Reset Portal',
                username: 'user1',
                password: 'pass1',
            });
            await waitForXtreamWorkspaceReady(page);
            await openDownloadsPage(page);

            const downloadFolder = join(dataDir, 'e2e-reset-downloads');
            await useDownloadsFolder(app, downloadFolder);
            const playlistId = await getPlaylistId(page, 'Reset Portal');

            const resumed = await interruptedDownload(page, rangeServer, {
                playlistId,
                xtreamId: 9801,
                title: 'E2E Reset Movie',
                downloadFolder,
            });
            expect(resumed?.range).toBe(
                `bytes=${rangeServer.interruptedBytes}-`
            );
            expect(resumed?.ifRange).toBe(INTERRUPTED_RANGE_SERVER_ETAG);

            // Without a validator the resume rewinds by the 256 KiB overlap
            // window instead of trusting the partial blindly — and never
            // sends If-Range.
            const rewound = await interruptedDownload(page, noValidatorServer, {
                playlistId,
                xtreamId: 9802,
                title: 'E2E No Validator Movie',
                downloadFolder,
            });
            expect(rewound?.range).toBe(
                `bytes=${noValidatorServer.interruptedBytes - 262_144}-`
            );
            expect(rewound?.ifRange).toBeUndefined();
        } finally {
            await closeElectronApp(app);
            await rangeServer.close();
            await noValidatorServer.close();
        }
    });
});
