import { inject, Injectable } from '@angular/core';
import type {
    ElectronDownloadFileDeletionResult,
    ElectronDownloadFileRemovalMode,
    ElectronDownloadFileSheetResult,
} from '@iptvnator/shared/interfaces';
import { downloader, type Downloader } from './downloader';
import { DownloadsService } from './downloads.service';

/**
 * « Retirer du disque » (C66 3 B, Hugo, 18 Nov 2026 at 12:55): asks Electron
 * to delete the chosen finished files, then their rows; each kept file comes
 * back with its reason. Never throws to the page. Kept apart from
 * DownloadsService, which is at the project's file-size limit.
 */
@Injectable({ providedIn: 'root' })
export class DownloadFileDeletionService {
    private readonly downloads = inject(DownloadsService);

    async deleteFiles(
        ids: readonly number[]
    ): Promise<ElectronDownloadFileDeletionResult> {
        const deleteFiles = this.downloads.isAvailable()
            ? downloader().downloadsDeleteFiles
            : undefined;
        if (!deleteFiles) return failed('Downloads not available');
        try {
            return await deleteFiles([...ids]);
        } catch (error) {
            console.error(
                '[DownloadFileDeletionService] Deleting files failed:',
                error
            );
            return failed(
                error instanceof Error ? error.message : String(error)
            );
        }
    }

    /**
     * The film sheet's « Supprimer du disque » (S2-15, C118 F5): one file, to
     * the recycle bin or for good. Never throws to the page.
     */
    removeFile(
        id: number,
        mode: ElectronDownloadFileRemovalMode
    ): Promise<ElectronDownloadFileSheetResult> {
        return this.sheetCall('removing', (bridge) =>
            bridge.downloadsRemoveFile?.(id, mode)
        );
    }

    /**
     * The film sheet's « Retélécharger » (S2-15, C118 F4): the file to the
     * recycle bin, then the film queued again. Never throws to the page.
     */
    redownloadFile(id: number): Promise<ElectronDownloadFileSheetResult> {
        return this.sheetCall('redownloading', (bridge) =>
            bridge.downloadsRedownloadFile?.(id)
        );
    }

    private async sheetCall(
        what: string,
        call: (
            bridge: Downloader
        ) => Promise<ElectronDownloadFileSheetResult> | undefined
    ): Promise<ElectronDownloadFileSheetResult> {
        const pending = this.downloads.isAvailable()
            ? call(downloader())
            : undefined;
        if (!pending) {
            return { outcome: 'unavailable', error: 'Downloads not available' };
        }
        try {
            return await pending;
        } catch (error) {
            console.error(
                `[DownloadFileDeletionService] ${what} a file failed:`,
                error
            );
            return {
                outcome: 'unavailable',
                error: error instanceof Error ? error.message : String(error),
            };
        }
    }
}

function failed(error: string): ElectronDownloadFileDeletionResult {
    return { success: false, results: [], freedBytes: 0, error };
}
