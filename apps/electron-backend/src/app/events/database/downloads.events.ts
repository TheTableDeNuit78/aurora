import { LocalFilmServer } from '../../services/local-film/local-film.server';
import { comingFilmOf } from './download-coming';
import { nativeStrings } from '../../services/native-strings';
import {
    clearCompletedDownloadsRequest,
    removeDownloadRequest,
} from './download-removal-requests';
import type { DownloadMetadataSnapshot } from '@iptvnator/shared/interfaces';
import { eq } from 'drizzle-orm';
import { app, dialog, ipcMain, net, shell } from 'electron';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join, win32 } from 'node:path';
import { getDatabase } from '../../database/connection';
import * as schema from '../../database/schema';
import { DownloadDirectoryAuthorizer } from './download-directory-authorization';
import { downloadFolderExists } from './download-folder-exists';
import { diskSpaceRequest } from './download-space-request';
import { deleteDownloadFilesRequest } from './download-file-deletion';
import {
    redownloadDownloadFileRequest,
    removeDownloadFileRequest,
} from './download-file-sheet';
import {
    decorateDownloadItemAsync,
    getDownloadFileAvailabilityWithTimeoutAsync,
} from './download-file-availability';
import { updateDownloadMetadataRequest } from './download-metadata-update';
import { withKeptArtwork } from './download-kept-artwork';
import { isDownloadMediaFile } from './download-media-file';
import {
    resumeDownloadRequest,
    retryDownloadRequest,
    startDownloadRequest,
    type StartDownloadRequest,
} from './download-requests';
import { redownloadMissingRequest } from './download-redownload';
import { moveDownloadRequest } from './download-move-request';
import { isMovePlacement, readQueueOrder } from './download-queue-order';
import { resetStaleDownloads as recoverStaleDownloads } from './download-recovery';
import {
    forgetStartupResume,
    resumeDownloadsCutByRestart,
} from './download-startup-resume';
import { cancelSpeedTest, speedTestRequest } from './download-speed-test';
import {
    broadcastDownloadUpdate,
    cancelDownload,
    pauseDownload,
    setMainWindow,
} from './download-runtime';

function getDownloadAuthorizationPath(): string {
    return join(
        app.getPath('userData'),
        'download-directory-authorization.json'
    );
}

const downloadDirectoryAuthorizer = new DownloadDirectoryAuthorizer({
    getDefaultDirectory: () => app.getPath('downloads'),
    loadSelectedDirectory: async () => {
        try {
            const stored = JSON.parse(
                await readFile(getDownloadAuthorizationPath(), 'utf-8')
            ) as { directory?: unknown };
            return typeof stored.directory === 'string'
                ? stored.directory
                : null;
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
                console.warn(
                    '[Downloads] Ignoring invalid folder authorization:',
                    error
                );
            }
            return null;
        }
    },
    saveSelectedDirectory: async (directory) => {
        const authorizationPath = getDownloadAuthorizationPath();
        const temporaryPath = `${authorizationPath}.${process.pid}.tmp`;
        await mkdir(app.getPath('userData'), { recursive: true });
        await writeFile(
            temporaryPath,
            JSON.stringify({ directory, version: 1 }),
            'utf-8'
        );
        await rename(temporaryPath, authorizationPath);
    },
});

async function isManagedDownloadFile(filePath: string): Promise<boolean> {
    if (!filePath) {
        return false;
    }
    try {
        const db = await getDatabase();
        const rows = await db
            .select({ id: schema.downloads.id })
            .from(schema.downloads)
            .where(eq(schema.downloads.filePath, filePath))
            .limit(1);
        return rows.length > 0;
    } catch (error) {
        console.error('Error verifying managed download path:', error);
        return false;
    }
}

ipcMain.handle(
    'DOWNLOADS_START',
    async (_event, data: StartDownloadRequest) => {
        try {
            return await startDownloadRequest(
                data,
                downloadDirectoryAuthorizer
            );
        } catch (error) {
            console.error('[Downloads] Error enqueuing download:', error);
            throw error;
        }
    }
);

ipcMain.handle('DOWNLOADS_CANCEL', async (_event, downloadId: number) => {
    forgetStartupResume(downloadId);
    try {
        console.log('[Downloads] Cancel download:', downloadId);
        return (await cancelDownload(downloadId))
            ? { success: true }
            : { error: 'Download not found in queue', success: false };
    } catch (error) {
        console.error('[Downloads] Error canceling download:', error);
        throw error;
    }
});

ipcMain.handle('DOWNLOADS_PAUSE', async (_event, downloadId: number) => {
    forgetStartupResume(downloadId);
    try {
        console.log('[Downloads] Pause download:', downloadId);
        return (await pauseDownload(downloadId))
            ? { success: true }
            : { error: 'Download not found in queue', success: false };
    } catch (error) {
        console.error('[Downloads] Error pausing download:', error);
        throw error;
    }
});

ipcMain.handle(
    'DOWNLOADS_RESUME',
    async (_event, downloadId: number, downloadFolder: string) => {
        forgetStartupResume(downloadId);
        try {
            return await resumeDownloadRequest(
                downloadId,
                downloadFolder,
                downloadDirectoryAuthorizer
            );
        } catch (error) {
            console.error('[Downloads] Error resuming download:', error);
            throw error;
        }
    }
);

// 4-22, monter ou descendre un téléchargement (C553 A, A, A).
ipcMain.handle(
    'DOWNLOADS_MOVE',
    (
        _event,
        downloadId: unknown,
        placement: unknown,
        downloadFolder: unknown
    ) => {
        // Put first, it starts at once. ↑ ↓ only change its place: cut off by
        // the restart, it still starts on its own, at its new place (4-40).
        if (isMovePlacement(placement) && placement.position === 'first') {
            forgetStartupResume(downloadId);
        }
        return moveDownloadRequest(
            downloadId,
            placement,
            downloadFolder,
            downloadDirectoryAuthorizer
        );
    }
);

ipcMain.handle(
    'DOWNLOADS_RETRY',
    async (_event, downloadId: number, downloadFolder: string) => {
        forgetStartupResume(downloadId);
        try {
            return await retryDownloadRequest(
                downloadId,
                downloadFolder,
                downloadDirectoryAuthorizer
            );
        } catch (error) {
            console.error('[Downloads] Error retrying download:', error);
            throw error;
        }
    }
);

ipcMain.handle(
    'DOWNLOADS_REDOWNLOAD_MISSING',
    async (_event, downloadId: number) => {
        const result = await redownloadMissingRequest(downloadId);
        if (result.recovered) {
            broadcastDownloadUpdate();
        }
        return result;
    }
);

ipcMain.handle('DOWNLOADS_REMOVE', (_event, downloadId: number) => {
    forgetStartupResume(downloadId);
    return removeDownloadRequest(downloadId);
});

// « Retirer du disque » (C66 3 B, Hugo, 18 Nov 2026 at 12:55): the chosen
// finished files deleted, then their rows; each kept file says why.
ipcMain.handle('DOWNLOADS_DELETE_FILES', (_event, downloadIds: unknown) =>
    deleteDownloadFilesRequest(downloadIds)
);

// The film sheet's « Supprimer du disque » and « Retélécharger » (S2-15, C118
// F4 and F5): one file, to the recycle bin or for good; nothing is erased
// when Windows refuses the bin.
ipcMain.handle(
    'DOWNLOADS_REMOVE_FILE',
    (_event, downloadId: unknown, mode: unknown) =>
        removeDownloadFileRequest(downloadId, mode)
);

ipcMain.handle('DOWNLOADS_REDOWNLOAD_FILE', (_event, downloadId: unknown) =>
    redownloadDownloadFileRequest(downloadId)
);

// « Tester le débit » (Hugo, 17 Nov 2026 at 11:12): a bounded read of the
// latest finished film or episode of this source, one test at a time. The
// servers' health (4-19) reads a film of the catalogue when there is none.
ipcMain.handle(
    'DOWNLOADS_SPEED_TEST',
    (_event, playlistId?: string, orCatalogue?: boolean) =>
        speedTestRequest(getDatabase, playlistId, undefined, {
            orCatalogue: orCatalogue === true,
        })
);

ipcMain.handle('DOWNLOADS_SPEED_TEST_CANCEL', () => cancelSpeedTest());

ipcMain.handle('DOWNLOADS_GET_LIST', async (_event, playlistId?: string) => {
    try {
        const db = await getDatabase();
        const query = db.select().from(schema.downloads);
        const rows = await (playlistId
            ? query
                  .where(eq(schema.downloads.playlistId, playlistId))
                  .orderBy(schema.downloads.createdAt)
            : query.orderBy(schema.downloads.createdAt));
        return await withKeptArtwork(
            Promise.all(rows.map((row) => decorateDownloadItemAsync(row))),
            !playlistId
        );
    } catch (error) {
        console.error('[Downloads] Error getting download list:', error);
        throw error;
    }
});

ipcMain.handle('DOWNLOADS_GET', async (_event, downloadId: number) => {
    try {
        const db = await getDatabase();
        const result = await db
            .select()
            .from(schema.downloads)
            .where(eq(schema.downloads.id, downloadId))
            .limit(1);
        return result[0] ? await decorateDownloadItemAsync(result[0]) : null;
    } catch (error) {
        console.error('[Downloads] Error getting download:', error);
        throw error;
    }
});

ipcMain.handle(
    'DOWNLOADS_UPDATE_METADATA',
    async (
        _event,
        downloadId: number,
        metadataSnapshot: DownloadMetadataSnapshot
    ) => updateDownloadMetadataRequest(downloadId, metadataSnapshot)
);

ipcMain.handle('DOWNLOADS_GET_DEFAULT_FOLDER', async () => {
    return downloadDirectoryAuthorizer.getPreferredDirectory();
});

// 3R-SAUVEGARDE-DOSSIER-TELECHARGEMENT (Hugo, 7 Dec 2026 at 03:14): the
// restore of a backup file takes its `downloadFolder` setting only when it is
// a folder on this PC (download-folder-exists.ts). Only the setting: downloads
// still go to the folder the main authorized — the one picked in the native
// dialog (DOWNLOADS_SELECT_FOLDER), else the system Downloads folder — which
// DOWNLOADS_GET_DEFAULT_FOLDER returns.
ipcMain.handle('DOWNLOADS_FOLDER_EXISTS', (_event, folder: unknown) =>
    downloadFolderExists(folder)
);

// Idea 132: the room of the download folder's disk, and the waiting rows whose
// disk has what they need again. The page resumes them: it alone knows whether
// a film is playing.
ipcMain.handle('DOWNLOADS_DISK_SPACE', () =>
    diskSpaceRequest(() => downloadDirectoryAuthorizer.getPreferredDirectory())
);

/**
 * The dialog's start as Windows writes it (`C:/Films` → `C:\Films`): the probe
 * also takes `C:/…`. Never applied to the system folder.
 */
function dialogStart(folder: string): string {
    return win32.normalize(folder);
}

// 3R-SAUVEGARDE-DOSSIER-CHOISIR (Hugo, 7 Dec 2026 at 03:14): a folder given
// only starts the dialog, if on this PC; the folder picked there is authorized.
ipcMain.handle('DOWNLOADS_SELECT_FOLDER', async (_event, folder: unknown) => {
    const result = await dialog.showOpenDialog({
        defaultPath:
            typeof folder === 'string' &&
            (await downloadFolderExists(folder)) === true
                ? dialogStart(folder)
                : app.getPath('downloads'),
        properties: ['openDirectory', 'createDirectory'],
        title: nativeStrings().selectDownloadFolder,
    });
    if (result.canceled || result.filePaths.length === 0) {
        return null;
    }
    return downloadDirectoryAuthorizer.authorizeSelectedDirectory(
        result.filePaths[0]
    );
});

async function isDownloadFileMissing(filePath: string): Promise<boolean> {
    const availability = await getDownloadFileAvailabilityWithTimeoutAsync({
        filePath,
        status: 'completed',
    });
    return availability === 'missing';
}

ipcMain.handle('DOWNLOADS_REVEAL_FILE', async (_event, filePath: string) => {
    if (
        !(await isManagedDownloadFile(filePath)) ||
        (await isDownloadFileMissing(filePath))
    ) {
        return { error: 'File not found', success: false };
    }
    shell.showItemInFolder(filePath);
    return { success: true };
});

/** Why a file may not be played, `null` for a download still on the disk. */
async function playRefusal(
    filePath: string
): Promise<{ error: string; success: false } | null> {
    if (!isDownloadMediaFile(filePath)) {
        return { error: 'Unsupported download media type', success: false };
    }
    if (
        !(await isManagedDownloadFile(filePath)) ||
        (await isDownloadFileMissing(filePath))
    ) {
        return { error: 'File not found', success: false };
    }
    return null;
}

const localFilms = new LocalFilmServer();

// Idea 130: the same film in the app's own player, by an address of this PC.
ipcMain.handle('DOWNLOADS_OPEN_FILE_HERE', async (_event, filePath: string) => {
    // Idea 131: still downloading, it plays as it comes.
    const coming = isDownloadMediaFile(filePath)
        ? await comingFilmOf(filePath)
        : null;
    const refusal = coming ? null : await playRefusal(filePath);
    return (
        refusal ?? {
            success: true,
            url: await localFilms.open(filePath, coming),
        }
    );
});

ipcMain.handle('DOWNLOADS_PLAY_FILE', async (_event, filePath: string) => {
    const refusal = await playRefusal(filePath);
    if (refusal) return refusal;
    const error = await shell.openPath(filePath);
    if (!error) {
        return { success: true };
    }
    return (await isDownloadFileMissing(filePath))
        ? { error: 'File not found', success: false }
        : { error, success: false };
});

ipcMain.handle('DOWNLOADS_CLEAR_COMPLETED', (_event, playlistId?: string) =>
    clearCompletedDownloadsRequest(playlistId)
);

/**
 * The startup pass (deferred-events.ts, once the database is up): the
 * recovery, then (4-40) the downloads it found cut off by the restart start
 * again on their own, in the background — the startup never waits for the
 * network — and in the folder « Resume » would use.
 */
async function resetStaleDownloads(): Promise<void> {
    const cutByRestart = await recoverStaleDownloads();
    if (!Array.isArray(cutByRestart) || cutByRestart.length === 0) return;
    void resumeDownloadsCutByRestart(cutByRestart, {
        isOnline: () => net.isOnline(),
        readOrder: async (ids) => readQueueOrder(await getDatabase(), ids),
        resume: async (downloadId) =>
            resumeDownloadRequest(
                downloadId,
                await downloadDirectoryAuthorizer.getPreferredDirectory(),
                downloadDirectoryAuthorizer
            ),
    });
}

export { resetStaleDownloads, setMainWindow };
