import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
    waitsForSpaceMessage,
    type ElectronDownloadItem,
} from '@iptvnator/shared/interfaces';
import type { LaunchedElectronApp } from './electron-test-fixtures';
import { openDownloads } from './workspace-bar.helpers';

const base: ElectronDownloadItem = {
    id: 1,
    playlistId: 'visual-source',
    xtreamId: 1,
    contentType: 'vod',
    title: 'The Last Observatory',
    url: 'https://media.example.test/movie.mp4',
    status: 'downloading',
    fileAvailability: 'available',
    bytesDownloaded: 384 * 1024 * 1024,
    totalBytes: 1024 * 1024 * 1024,
    filePath: '/fictional/downloads/observatory.mp4',
};
export const styleDownloads: ElectronDownloadItem[] = [
    base,
    {
        ...base,
        id: 2,
        xtreamId: 2,
        title: 'Across the Northern Sea — a very long expedition title',
        status: 'paused',
        // Idea 132: its disk lacks room, it resumes on its own.
        errorMessage: waitsForSpaceMessage(5.4 * 1024 ** 3),
    },
    {
        ...base,
        id: 3,
        xtreamId: 3,
        title: 'Signal from Tomorrow',
        status: 'failed',
        errorMessage:
            'The connection was interrupted. Retry to continue the download.',
    },
    {
        ...base,
        id: 4,
        xtreamId: 4,
        title: 'A Map of Quiet Places',
        status: 'completed',
        fileAvailability: 'missing',
    },
    { ...base, id: 5, xtreamId: 5, title: 'City Lights', status: 'completed' },
    ...[1, 2].map((episodeNumber): ElectronDownloadItem => ({
        ...base,
        id: 5 + episodeNumber,
        xtreamId: 5 + episodeNumber,
        // The title the app gives a downloaded episode
        // (xtream-series-download.adapter.ts: « <series> - S01E01 - <episode> »),
        // from which « Sur le disque » names its series row.
        title: `The Glass Coast - S01E0${episodeNumber} - Episode ${episodeNumber}`,
        contentType: 'episode',
        seriesXtreamId: 90,
        seasonNumber: 1,
        episodeNumber,
        status: 'completed',
    })),
];
/**
 * Idea 136: what runs fails, as the main process says it, while the page is
 * open. Returns the ids « Réessayer » then asks for, in their order.
 */
export async function failDownloads(
    app: LaunchedElectronApp,
    reasons: Readonly<Record<number, string>>
): Promise<() => Promise<number[]>> {
    const downloads = styleDownloads.map((item): ElectronDownloadItem => {
        const errorMessage = reasons[item.id];
        return errorMessage
            ? { ...item, status: 'failed', errorMessage }
            : item;
    });
    const tried = await app.electronApp.evaluateHandle(
        ({ BrowserWindow, ipcMain }, list) => {
            const ids: number[] = [];
            ipcMain.removeHandler('DOWNLOADS_GET_LIST');
            ipcMain.handle('DOWNLOADS_GET_LIST', () => list);
            ipcMain.removeHandler('DOWNLOADS_RETRY');
            ipcMain.handle('DOWNLOADS_RETRY', (_event, id: number) => {
                ids.push(id);
                return { success: true };
            });
            for (const window of BrowserWindow.getAllWindows()) {
                window.webContents.send('DOWNLOADS_UPDATE_EVENT');
            }
            return ids;
        },
        downloads
    );
    return () => tried.jsonValue();
}
/** The downloads above, then Téléchargements (the recordings left: C125). */
export async function seedDownloadStyles(app: LaunchedElectronApp) {
    await app.electronApp.evaluate(
        ({ ipcMain }, { downloads }) => {
            const handlers: Record<string, unknown> = {
                DOWNLOADS_GET_LIST: downloads,
                DOWNLOADS_GET_DEFAULT_FOLDER:
                    '/fictional/Library/Media/Downloaded programmes',
                DOWNLOADS_DISK_SPACE: { freeBytes: 6 * 1024 ** 3, ready: [] },
            };
            for (const [channel, value] of Object.entries(handlers)) {
                ipcMain.removeHandler(channel);
                ipcMain.handle(channel, () => value);
            }
            ipcMain.removeHandler('DOWNLOADS_GET');
            ipcMain.handle('DOWNLOADS_GET', (_event, id: number) =>
                downloads.find((item) => item.id === id)
            );
            ipcMain.removeHandler('DOWNLOADS_PAUSE');
            ipcMain.handle(
                'DOWNLOADS_PAUSE',
                () =>
                    new Promise((resolve) =>
                        setTimeout(() => resolve({ success: true }), 1200)
                    )
            );
        },
        { downloads: styleDownloads }
    );
    await app.mainWindow.goto(
        pathToFileURL(resolve(__dirname, '../../../dist/apps/web/index.html'))
            .href
    );
    await openDownloads(app.mainWindow);
}
