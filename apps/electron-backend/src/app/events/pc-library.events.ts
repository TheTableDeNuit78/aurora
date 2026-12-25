import { dialog, ipcMain, shell, type BrowserWindow } from 'electron';
import { localFilms } from '../services/local-film/local-film.server';
import { nativeStrings } from '../services/native-strings';
import type { PcLibrary } from '../services/pc-library/pc-library';

let mainWindow: BrowserWindow | null = null;

/** The page shown now: macOS can rebuild the window while the app runs. */
export function setPcLibraryWindow(window: BrowserWindow): void {
    mainWindow = window;
}

export function tellPcLibraryChanged(): void {
    if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('PC_LIBRARY_CHANGED');
    }
}

/**
 * « Mes fichiers »: the page names a file by its `id` alone, and a folder only
 * through Windows' own dialog. No path of the page's is ever opened.
 */
export function registerPcLibraryEvents(library: PcLibrary): void {
    ipcMain.handle('PC_LIBRARY_GET', () => library.contents());
    ipcMain.handle('PC_LIBRARY_RESCAN', () => library.rescan());
    ipcMain.handle('PC_LIBRARY_ADD_FOLDER', async () => {
        const { canceled, filePaths } = await dialog.showOpenDialog({
            properties: ['openDirectory'],
            title: nativeStrings().addLibraryFolder,
        });
        const [folder] = filePaths;
        return canceled || !folder ? null : library.addFolder(folder);
    });
    ipcMain.handle('PC_LIBRARY_REMOVE_FOLDER', (_event, path: unknown) =>
        library.removeFolder(String(path))
    );
    ipcMain.handle('PC_LIBRARY_OPEN', async (_event, id: unknown) => {
        const path = await library.pathOf(String(id));
        return path ? localFilms.open(path) : null;
    });
    ipcMain.handle('PC_LIBRARY_OPEN_OUTSIDE', async (_event, id: unknown) => {
        const path = await library.pathOf(String(id));
        // `openPath` answers with why it failed, '' when it did not.
        return path !== null && (await shell.openPath(path)) === '';
    });
    ipcMain.handle('PC_LIBRARY_REVEAL', async (_event, id: unknown) => {
        const path = await library.pathOf(String(id));
        if (path) shell.showItemInFolder(path);
        return path !== null;
    });
    ipcMain.handle(
        'PC_LIBRARY_SAVE_PLACE',
        (
            _event,
            id: unknown,
            place: { durationSeconds: number; positionSeconds: number }
        ) => library.savePlace(String(id), place)
    );
}
