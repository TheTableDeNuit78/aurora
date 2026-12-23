import type { ElectronDownloadRelocationProgress } from '@iptvnator/shared/interfaces';
import { app, dialog, ipcMain, type WebContents } from 'electron';
import { basename, dirname, extname } from 'node:path';
import { nativeStrings } from '../../services/native-strings';
import { findFileRequest } from './download-find-file';
import { downloadFolderExists } from './download-folder-exists';
import {
    relocateFilesRequest,
    stopRelocation,
} from './download-relocate-files';

/**
 * Idea 145: the page only ever names downloads. The folder and the file come
 * from Windows' own dialogs, opened here.
 */

const PROGRESS_EVERY_MS = 250;

async function dialogStart(folder: string): Promise<string> {
    return (await downloadFolderExists(folder))
        ? folder
        : app.getPath('downloads');
}

async function chooseFolder(start: string): Promise<string | null> {
    const { canceled, filePaths } = await dialog.showOpenDialog({
        defaultPath: await dialogStart(start),
        properties: ['openDirectory', 'createDirectory'],
        title: nativeStrings().moveDownloads,
    });
    return canceled ? null : (filePaths[0] ?? null);
}

async function chooseLostFile(oldPath: string): Promise<string | null> {
    const name = basename(oldPath);
    const { canceled, filePaths } = await dialog.showOpenDialog({
        defaultPath: await dialogStart(dirname(oldPath)),
        filters: [{ name, extensions: [extname(oldPath).slice(1)] }],
        properties: ['openFile'],
        title: nativeStrings().findDownload.replace('{{name}}', () => name),
    });
    return canceled ? null : (filePaths[0] ?? null);
}

/** Four times a second at most, and at once when the next film starts. */
function tellProgress(
    page: WebContents
): (progress: ElectronDownloadRelocationProgress) => void {
    let film: number | undefined;
    let last = 0;
    return (progress) => {
        const now = Date.now();
        if (progress.downloadId === film && now - last < PROGRESS_EVERY_MS)
            return;
        film = progress.downloadId;
        last = now;
        if (!page.isDestroyed())
            page.send('DOWNLOADS_RELOCATE_PROGRESS', progress);
    };
}

ipcMain.handle('DOWNLOADS_RELOCATE_FILES', (event, ids: unknown) =>
    relocateFilesRequest(ids, {
        chooseFolder,
        onProgress: tellProgress(event.sender),
    })
);

ipcMain.handle('DOWNLOADS_STOP_RELOCATION', () => stopRelocation());

ipcMain.handle('DOWNLOADS_FIND_FILE', (_event, downloadId: unknown) =>
    findFileRequest(downloadId, chooseLostFile)
);
