/**
 * 3R-FIREBASE-TOUT-PETIT (Hugo, 2 Dec 2026 at 21:43: « Tout ce qui prend peu
 * de place dans Firebase, sauf les téléchargements »): the titles taken off
 * the window's Home page, handed to the base for the backup, and read from it
 * by a window that has none (a new PC). Kept even with no backup yet, so one
 * connected later finds them; never an error back to the window.
 *
 * Outside Electron (the startup's tests), `ipcMain` is missing: nothing is
 * registered, nothing throws.
 */
import { ipcMain } from 'electron';
import {
    FIREBASE_BACKUP_KEEP_LISTS,
    FIREBASE_BACKUP_READ_LISTS,
} from '@iptvnator/shared/interfaces/ipc-commands';
import { getDatabase } from '../database/connection';
import { pcTitleListsChanged } from '../services/hosted-mirror-signal';
import {
    keepListsForBackup,
    readKeptLists,
} from '../services/firebase-backup/backup-lists-mirror';

let registered = false;
/** His lists of titles, as the window handed them last. */
let titleLists: unknown;

/** Never a list's text: the error's name and code only. */
function log(message: string, error?: unknown): void {
    const code =
        typeof error === 'object' && error !== null && 'code' in error
            ? String((error as { code: unknown }).code)
            : '';
    const name = error instanceof Error ? error.name : '';
    console.warn(`[firebase-backup] ${message}`, name, code);
}

/** The two IPC commands of the lists; once. */
export function registerFirebaseBackupListsEvents(): void {
    if (registered || !ipcMain) return;
    registered = true;
    ipcMain.handle(
        FIREBASE_BACKUP_KEEP_LISTS,
        async (_event, lists: unknown) => {
            await keepListsForBackup({ database: getDatabase, log }, lists);
            // Idea 122: handed at each gesture, so the phone has them at once.
            const next = (lists as { titleLists?: unknown } | null)?.titleLists;
            if (next === titleLists) return;
            titleLists = next;
            pcTitleListsChanged();
        }
    );
    ipcMain.handle(FIREBASE_BACKUP_READ_LISTS, () =>
        readKeptLists({ database: getDatabase, log })
    );
}
